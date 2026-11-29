import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { LearningObservation, ObservationInput, Scope } from "@aistudy/contracts";
import { createOpeningLearningRepository } from "@aistudy/database";
import type { Sql } from "postgres";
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

const VALID_VERDICTS = new Set<TeachbackVerdict>([
  "full_rebuttal_verified",
  "symptom_step_trapped",
  "right_step_wrong_repair",
  "missed_flaw",
]);

export class TeachbackServiceError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "VALIDATION",
    message: string,
    readonly status: 404 | 400,
  ) {
    super(message);
    this.name = "TeachbackServiceError";
  }
}

export type OwnedCourseRecord = {
  id: string;
  title: string;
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
};

export type TeachbackServiceDeps = {
  readOwnedCourse(scope: Scope, courseId: string): Promise<OwnedCourseRecord | null>;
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
      requirementKey: string;
      effectiveHeadsOnly?: boolean;
      excludeClientKey?: string;
    },
  ): Promise<readonly StoredTeachbackObservation[]>;
  findObservationByClientKey(
    scope: Scope,
    clientKey: string,
  ): Promise<StoredTeachbackObservation | null>;
  hasDeliveredCourseHelpExposure(scope: Scope, courseId: string): Promise<boolean>;
  insertObservation(
    scope: Scope,
    input: ObservationInput,
    options: { requirementKey: string },
  ): Promise<Pick<LearningObservation, "id" | "assistance">>;
  now?: () => Date;
  generateId?: () => string;
};

type SerializedTeachbackAnswer = {
  kind: "teachback_diagnosis";
  version: string;
  challengeId: string;
  requirementKey: string;
  submission: TeachbackDiagnosisSubmissionPayload;
  verdict: TeachbackVerdict;
  evaluatedAt: string;
};

export function buildTeachbackTarget(courseId: string, requirementKey?: string | null): TeachbackTarget {
  const normalized = normalizeRequirementKey(requirementKey);
  if (normalized !== null) {
    return { courseId, requirementKey: normalized };
  }
  return { courseId, conceptId: DEFAULT_TEACHBACK_REQUIREMENT_KEY, requirementKey: null };
}

function resolveEffectiveRequirementKey(target: TeachbackTarget): string {
  return target.requirementKey ?? target.conceptId ?? DEFAULT_TEACHBACK_REQUIREMENT_KEY;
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
  };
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

function parseTeachbackAnswer(raw: string): SerializedTeachbackAnswer | null {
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
  if (typeof obj.evaluatedAt !== "string" || obj.evaluatedAt.length === 0) return null;
  if (typeof obj.verdict !== "string" || !VALID_VERDICTS.has(obj.verdict as TeachbackVerdict)) {
    return null;
  }
  const submission = parseTeachbackSubmission(obj.submission, obj.challengeId);
  if (!submission) return null;

  return {
    kind: "teachback_diagnosis",
    version: obj.version,
    challengeId: obj.challengeId,
    requirementKey: obj.requirementKey,
    submission,
    verdict: obj.verdict as TeachbackVerdict,
    evaluatedAt: obj.evaluatedAt,
  };
}

function serializeTeachbackAnswer(payload: SerializedTeachbackAnswer): string {
  return JSON.stringify({
    kind: payload.kind,
    version: payload.version,
    challengeId: payload.challengeId,
    requirementKey: payload.requirementKey,
    submission: payload.submission,
    verdict: payload.verdict,
    evaluatedAt: payload.evaluatedAt,
  });
}

export function createSqlTeachbackDeps(sql: Sql): TeachbackServiceDeps {
  const learningRepo = createOpeningLearningRepository(sql);

  return {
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

    async listActiveRetestWindows(scope: Scope, courseId: string): Promise<readonly TeachbackRetestWindow[]> {
      const rows = await sql`SELECT course_id, requirement_key, status, deadline_at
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
      const rows = await sql`SELECT l.id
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
        requirementKey: string;
        effectiveHeadsOnly?: boolean;
        excludeClientKey?: string;
      },
    ): Promise<readonly StoredTeachbackObservation[]> {
      if (options.effectiveHeadsOnly) {
        const rows = await sql`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at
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
            AND COALESCE(o.revision_kind, 'original') <> 'retract'
          ORDER BY o.occurred_at DESC, o.id DESC
          LIMIT 50`;
        return rows.map((row) => mapStoredObservationRow(row as Record<string, unknown>));
      }
      if (options.excludeClientKey) {
        const rows = await sql`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at
          FROM opening_learning_observations o
          WHERE o.workspace_id = ${scope.workspaceId}
            AND o.owner_user_id = ${scope.ownerUserId}
            AND o.course_id = ${courseId}
            AND o.skill_label = ${options.skillLabel}
            AND o.requirement_key = ${options.requirementKey}
            AND o.client_key <> ${options.excludeClientKey}
          ORDER BY o.occurred_at DESC, o.id DESC
          LIMIT 50`;
        return rows.map((row) => mapStoredObservationRow(row as Record<string, unknown>));
      }
      const rows = await sql`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at
        FROM opening_learning_observations o
        WHERE o.workspace_id = ${scope.workspaceId}
          AND o.owner_user_id = ${scope.ownerUserId}
          AND o.course_id = ${courseId}
          AND o.skill_label = ${options.skillLabel}
          AND o.requirement_key = ${options.requirementKey}
        ORDER BY o.occurred_at DESC, o.id DESC
        LIMIT 50`;
      return rows.map((row) => mapStoredObservationRow(row as Record<string, unknown>));
    },

    async findObservationByClientKey(
      scope: Scope,
      clientKey: string,
    ): Promise<StoredTeachbackObservation | null> {
      const rows = await sql`SELECT o.id, o.session_id, o.course_id, o.requirement_key, o.answer, o.assistance, o.client_key, o.occurred_at
        FROM opening_learning_observations o
        WHERE o.workspace_id = ${scope.workspaceId}
          AND o.owner_user_id = ${scope.ownerUserId}
          AND o.client_key = ${clientKey}
        LIMIT 1`;
      const row = rows[0];
      return row ? mapStoredObservationRow(row as Record<string, unknown>) : null;
    },

    async hasDeliveredCourseHelpExposure(scope: Scope, courseId: string): Promise<boolean> {
      const rows = await sql`SELECT 1 AS hit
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

    async insertObservation(
      scope: Scope,
      input: ObservationInput,
      options: { requirementKey: string },
    ): Promise<Pick<LearningObservation, "id" | "assistance">> {
      return learningRepo.insertObservation(scope, input, options);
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
      const effectiveRequirementKey = resolveEffectiveRequirementKey(challenge.target);

      const observations = await deps.listTeachbackObservations(scope, course.id, {
        skillLabel: TEACHBACK_SKILL_LABEL,
        requirementKey: effectiveRequirementKey,
        effectiveHeadsOnly: true,
      });

      let latestDiagnosis: TeachbackLatestDiagnosis | null = null;
      for (const row of observations) {
        const parsed = parseTeachbackAnswer(row.answer);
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
            assistance: normalizeTeachbackAssistance(row.assistance),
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
      const snapshot = await readFreshSnapshot(scope, course.id);
      const requirementKey = extractRequirementKeyFromBody(rawInput);
      const challenge = binarySearchTeachback(buildTeachbackTarget(course.id, requirementKey));

      // Re-check active retest windows before validating submission fields or challengeId.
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

      const submission = buildSubmission(input);
      const evaluated = recordTeachbackDiagnosis(challenge, submission, snapshot);
      const effectiveRequirementKey = resolveEffectiveRequirementKey(challenge.target);
      const clientKey = input.clientKey ?? `teachback:${course.id}:${generateId()}`;
      const normalizedNodeId = input.nodeId ? input.nodeId.toLowerCase() : undefined;

      const existingByKey = input.clientKey
        ? await deps.findObservationByClientKey(scope, clientKey)
        : null;
      const parsedExisting = existingByKey ? parseTeachbackAnswer(existingByKey.answer) : null;
      const isMatchingReplay = Boolean(
        existingByKey &&
          parsedExisting &&
          existingByKey.courseId === course.id &&
          existingByKey.requirementKey === effectiveRequirementKey &&
          parsedExisting.challengeId === challenge.challengeId &&
          parsedExisting.requirementKey === effectiveRequirementKey &&
          parsedExisting.verdict === evaluated.verdict &&
          isDeepStrictEqual(parsedExisting.submission, submission),
      );

      let result: TeachbackDiagnosisRecord;
      let assistance: TeachbackAssistance;
      let sessionId: string;
      let answer: string;

      if (isMatchingReplay && existingByKey && parsedExisting) {
        result = {
          ...evaluated,
          evaluatedAt: parsedExisting.evaluatedAt,
        };
        assistance = normalizeTeachbackAssistance(existingByKey.assistance);
        sessionId = existingByKey.sessionId;
        answer = existingByKey.answer;
      } else {
        result = evaluated;
        const [priorRows, hasHelpExposure] = await Promise.all([
          deps.listTeachbackObservations(scope, course.id, {
            skillLabel: TEACHBACK_SKILL_LABEL,
            requirementKey: effectiveRequirementKey,
            excludeClientKey: clientKey,
          }),
          deps.hasDeliveredCourseHelpExposure(scope, course.id),
        ]);
        const hasPriorDiagnosis = priorRows.some((row) => {
          const parsed = parseTeachbackAnswer(row.answer);
          return (
            parsed !== null &&
            parsed.challengeId === challenge.challengeId &&
            parsed.requirementKey === effectiveRequirementKey
          );
        });
        assistance = hasPriorDiagnosis || hasHelpExposure ? "hinted" : "independent";

        const existingSessionId = await deps.findTeachbackSession(
          scope,
          course.id,
          TEACHBACK_SKILL_LABEL,
        );
        sessionId =
          existingSessionId ??
          (await deps.createTeachbackSession(scope, {
            courseId: course.id,
            skillLabel: TEACHBACK_SKILL_LABEL,
          })).id;

        answer = serializeTeachbackAnswer({
          kind: "teachback_diagnosis",
          version: result.version,
          challengeId: challenge.challengeId,
          requirementKey: effectiveRequirementKey,
          submission,
          verdict: result.verdict,
          evaluatedAt: result.evaluatedAt,
        });
      }

      const outcome = result.verdict === "full_rebuttal_verified" ? "correct" : "incorrect";
      const recorded = await deps.insertObservation(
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
        result,
        feedback: buildTeachbackFeedback(result.verdict),
        evidence: {
          observationId: recorded.id,
          assistance: normalizeTeachbackAssistance(recorded.assistance),
          requirementKey: effectiveRequirementKey,
          masteryEstablished: false,
        },
      };
    },
  };
}

export function createTeachbackService(sql: Sql, options: { now?: () => Date } = {}) {
  return createTeachbackServiceFromDeps({
    ...createSqlTeachbackDeps(sql),
    now: options.now,
  });
}

export type TeachbackService = ReturnType<typeof createTeachbackService>;
