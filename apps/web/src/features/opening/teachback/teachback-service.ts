import "server-only";
import type { Scope } from "@aistudy/contracts";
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
  buildTeachbackFeedback,
  extractRequirementKeyFromBody,
  normalizeRequirementKey,
  teachbackSubmitRequestSchema,
  type TeachbackDiagnosisResponse,
  type TeachbackLaunchResponse,
  type TeachbackSubmitRequest,
} from "./teachback-types";

const DEFAULT_TEACHBACK_CONCEPT_ID = "closed-interval-binary-search";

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

export type TeachbackServiceDeps = {
  readOwnedCourse(scope: Scope, courseId: string): Promise<OwnedCourseRecord | null>;
  listActiveRetestWindows(scope: Scope, courseId: string): Promise<readonly TeachbackRetestWindow[]>;
  now?: () => Date;
};

export function buildTeachbackTarget(courseId: string, requirementKey?: string | null): TeachbackTarget {
  const normalized = normalizeRequirementKey(requirementKey);
  if (normalized !== null) {
    return { courseId, requirementKey: normalized };
  }
  return { courseId, conceptId: DEFAULT_TEACHBACK_CONCEPT_ID, requirementKey: null };
}

function toIsoTimestamp(value: unknown): string | null {
  if (value == null) return null;
  const parsed = new Date(value as string | Date);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toISOString();
}

export function createSqlTeachbackDeps(sql: Sql): TeachbackServiceDeps {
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
      return {
        courseId: course.id,
        courseTitle: course.title,
        challenge: view,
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
      const result = recordTeachbackDiagnosis(challenge, submission, snapshot);
      return {
        result,
        feedback: buildTeachbackFeedback(result.verdict),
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
