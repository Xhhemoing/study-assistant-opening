import type { Sql, TransactionSql } from "postgres";
import { repairDecodedLatexInJson } from "@aistudy/domain/opening/ai-policy";
import {
  courseRouteActivityContextSchema,
  courseSourcePurposeAllows,
  TEACHING_RESERVED_EXIT_COPY,
  teachingHintResponseSchema,
  teachingPartialHintsSchema,
  type CourseSourcePurpose,
  type Scope,
  type TeachingAnswerKey,
  type TeachingBlockRef,
  type TeachingHintLevel,
  type TeachingHintResponse,
  type TeachingPartialHints,
  type TeachingSourceRef,
} from "@aistudy/contracts";
import { admitLearningSources, learningError, lockLearningOwner, lockWorkspaceLearningHistory } from "./opening-learning-facts";
import { assertOpeningCourseExamSourceCurrent } from "./opening-course-exam-origin";
import { readOpeningReservedIssuedItem } from "./opening-course-reserved-selection";
import { generateOpeningStudyExposure, mapOpeningStudyExposure, releaseOpeningStudyExposure } from "./opening-study-exposure";

type Question = {
  attemptId: string; activityId: string; blockId: string; contentVersion: number;
  courseId: string; sessionId: string; itemVersionId: string | null;
  answer: string | null; referenceSourceId: string | null; hints: TeachingPartialHints | undefined;
  allowsVerificationExit: boolean;
  reservedVerificationBinding: boolean;
  submitted: boolean;
};

/** Resolve only the bound question and its adjacent hidden answer at the pinned revision.
 * Workspace lock precedes activity/attempt locks, matching answer/exposure writes. */
async function readQuestion(tx: TransactionSql, scope: Scope,
  input: { attemptId: string; activityId?: string; blockId?: string }, requireSubmitted: boolean, readOnly = false): Promise<Question> {
  if (!readOnly) await lockWorkspaceLearningHistory(tx, scope);
  await lockLearningOwner(tx, scope);
  const [attempt] = await tx`SELECT * FROM opening_learning_attempts WHERE id=${input.attemptId}
    AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
  if (!attempt || requireSubmitted && !attempt.submitted_at) throw learningError("NOT_FOUND", "submitted teaching attempt not found");
  const intent = attempt.create_intent as { teachingBlock?: { blockId?: unknown; contentVersion?: unknown } };
  const binding = intent.teachingBlock;
  if (!binding || typeof binding.blockId !== "string" || !Number.isInteger(binding.contentVersion)) throw learningError("VALIDATION", "attempt is not a teaching question");
  if (input.activityId && attempt.activity_id !== input.activityId) throw learningError("NOT_FOUND", "submitted teaching attempt not found");
  if (input.blockId && binding.blockId !== input.blockId) throw learningError("VALIDATION", "attempt does not belong to this teaching question");
  const activityId = String(attempt.activity_id), blockId = binding.blockId, contentVersion = Number(binding.contentVersion);
  const [activity] = await tx`SELECT a.* FROM opening_teaching_activities a
    JOIN workspaces w ON w.id=a.workspace_id AND w.owner_user_id=${scope.ownerUserId}
    WHERE a.id=${activityId} AND a.workspace_id=${scope.workspaceId} AND a.owner_user_id=${scope.ownerUserId} FOR SHARE OF a`;
  if (!activity) throw learningError("NOT_FOUND", "teaching activity not found");
  await assertOpeningCourseExamSourceCurrent(tx, scope, { id: activityId, clientKey: String(activity.client_key) }, { readOnly });
  if (Number(activity.content_version) !== contentVersion) throw learningError("CONFLICT", "teaching content changed; the attempt belongs to an earlier version");
  const admitted = await admitLearningSources(tx, scope, activity.source_ids as string[], { recordVersions: !readOnly });
  const currentVersions = new Map(admitted.map(source => [String(source.id), Number(source.version)]));
  const [spec] = await tx`SELECT * FROM opening_teaching_activity_specs WHERE activity_id=${activityId}
    AND workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId} FOR SHARE`;
  if (!spec) throw learningError("NOT_FOUND", "teaching content not found");
  if (Number(spec.version) !== contentVersion) throw learningError("CONFLICT", "teaching specification version changed");
  const capturedVersions = attempt.source_versions as Record<string, number>;
  const sourceRefs = spec.source_refs as TeachingSourceRef[];
  for (const ref of sourceRefs) {
    const version = ref.version == null ? NaN : Number(ref.version);
    if (Number.isInteger(version) && (currentVersions.get(ref.sourceId) !== version || capturedVersions[ref.sourceId] !== version)) {
      throw learningError("CONFLICT", "teaching reference material version changed; reread the teaching content");
    }
  }
  const referencedSourceIds = [...new Set([...(activity.source_ids as string[]), ...sourceRefs.map(ref => ref.sourceId)])].sort();
  if (activity.course_id && referencedSourceIds.length) {
    const memberships = await tx`SELECT asset_id,purpose FROM course_asset_memberships
      WHERE workspace_id=${scope.workspaceId} AND course_id=${String(activity.course_id)}
        AND asset_type='source' AND asset_id=ANY(${referencedSourceIds}::uuid[]) FOR SHARE`;
    const bySource = new Map(memberships.map(row => [String(row.asset_id), row.purpose as CourseSourcePurpose | null]));
    if (referencedSourceIds.some(id => !bySource.has(id) || !courseSourcePurposeAllows(bySource.get(id) ?? null, "practice"))) {
      throw learningError("CONFLICT", "教学材料用途已变化，不能用于练习提示或查看参考答案");
    }
  }
  const ordered = [...spec.block_order as TeachingBlockRef[]].sort((a, b) => a.position - b.position);
  const index = ordered.findIndex(block => block.blockId === blockId && (block.role === "prompt" || block.blockType === "question" || block.blockType === "prompt"));
  if (index < 0) throw learningError("VALIDATION", "teaching question not found");

  // Reserved retest items never unlock teaching hints or sealed answers; check reserved binding before reading answer_key blocks.
  let allowsVerificationExit = false;
  let reservedVerificationBinding = false;
  const goal = activity.goal_json as { reservedStart?: unknown; courseRoute?: unknown } | null;
  const reservedKey = String(attempt.client_key ?? "");
  const hasReservedPrefix = goal?.reservedStart != null || reservedKey.startsWith("reserved-issued:");
  if (hasReservedPrefix) {
    reservedVerificationBinding = true;
    if (attempt.item_version_id && attempt.problem_id && activity.course_id === attempt.course_id) {
      const issued = await readOpeningReservedIssuedItem(tx, scope, activityId, blockId);
      allowsVerificationExit = issued != null && issued.id === attempt.item_version_id && issued.problem_id === attempt.problem_id
        && issued.course_id === attempt.course_id && reservedKey === `reserved-issued:${issued.reserved_question_id}`;
    }
  }

  const following = ordered[index + 1];
  let body: Record<string, unknown> | undefined;
  if (!reservedVerificationBinding && following && (following.role === "answer_key" || following.blockType === "answer_key" || following.blockType === "solution")) {
    const [revision] = await tx`SELECT blocks FROM library_revisions WHERE workspace_id=${scope.workspaceId}
      AND document_id=${spec.document_id} AND revision_number=${spec.revision_number}`;
    if (!revision) throw learningError("NOT_FOUND", "teaching revision not found");
    const stored = (revision.blocks as Array<{ id: string; content: Record<string, unknown> }>).find(row => row.id === following.blockId)?.content;
    // Append-only revision: repair pre-parseModelJson decoded LaTeX at read time.
    body = stored ? repairDecodedLatexInJson(stored).value : undefined;
  }

  if (!reservedVerificationBinding && attempt.item_version_id && attempt.problem_id && activity.course_id === attempt.course_id) {
    const route = courseRouteActivityContextSchema.safeParse(goal?.courseRoute).data;
    const isRouteRetest = route != null && route.requirementKey === attempt.requirement_key && route.retestId != null;
    const isPromptOnlyVerification = body?.hints == null && route != null && route.requirementKey === attempt.requirement_key
      && (route.action === "transfer_check" || route.action === "comprehensive");
    if (isRouteRetest || isPromptOnlyVerification) {
      reservedVerificationBinding = true;
      allowsVerificationExit = true;
    }
  }

  const answer = reservedVerificationBinding
    ? undefined
    : body && [body.text, body.markdown, body.answer, body.solution].find((value): value is string => typeof value === "string" && Boolean(value.trim()));
  const ownCitations = new Set(Array.isArray(body?.citedChunkIds) ? body.citedChunkIds.filter((id): id is string => typeof id === "string") : []);
  const candidates = reservedVerificationBinding
    ? []
    : sourceRefs.filter(ref => ref.chunkId && ownCitations.has(ref.chunkId)
      && ref.version != null && Number.isInteger(Number(ref.version))
      && capturedVersions[ref.sourceId] === Number(ref.version) && currentVersions.get(ref.sourceId) === Number(ref.version));
  const chunks = candidates.length ? await tx`SELECT c.id,c.source_id,c.source_version FROM opening_source_chunks c
    JOIN opening_sources s ON s.id=c.source_id WHERE s.workspace_id=${scope.workspaceId}
      AND c.id::text=ANY(${candidates.map(ref => ref.chunkId!)}::text[]) FOR SHARE OF c,s` : [];
  const reference = candidates.find(ref => chunks.some(chunk => String(chunk.id) === ref.chunkId
    && String(chunk.source_id) === ref.sourceId && Number(chunk.source_version) === Number(ref.version)));
  const hints = reservedVerificationBinding ? undefined : teachingPartialHintsSchema.safeParse(body?.hints).data;
  return { attemptId: input.attemptId, activityId, blockId, contentVersion, courseId: String(attempt.course_id),
    sessionId: String(attempt.session_id), itemVersionId: attempt.item_version_id == null ? null : String(attempt.item_version_id),
    answer: answer?.slice(0, 20_000) ?? null, referenceSourceId: reference?.sourceId ?? null, hints,
    allowsVerificationExit, reservedVerificationBinding, submitted: Boolean(attempt.submitted_at) };
}

function hintContent(question: Question, level: TeachingHintLevel): { text: string; hintStage: TeachingHintLevel | null } {
  if (question.reservedVerificationBinding) {
    if (level === 1 && question.allowsVerificationExit) {
      return { text: TEACHING_RESERVED_EXIT_COPY, hintStage: null };
    }
    throw learningError("CONFLICT", "保留复测题不释放分级教学提示；可退出独立验证转为普通练习并保留当前草稿。");
  }
  if (level === 4) {
    if (!question.answer) throw learningError("CONFLICT", "此题没有可读取的完整参考答案；原作答已保留，仍可继续学习。");
    return { text: question.answer, hintStage: level };
  }
  if (question.hints) {
    const text = question.hints[({ 1: "direction", 2: "concept", 3: "firstStep" } as const)[level]];
    if (level === 3 && question.answer && text.trim() === question.answer.trim()) {
      throw learningError("CONFLICT", "局部示范不能直接包含完整密封答案；原作答已保留。");
    }
    return { text, hintStage: level };
  }
  throw learningError("CONFLICT", "此版教学内容没有分级提示，仍可提交作答；需要提示时请重新生成教学内容。");
}

const PROGRESSIVE_LEVELS = [1, 2, 3] as const;
const releaseKey = (attemptId: string, level: TeachingHintLevel) => `teaching-hint-v1:${attemptId}:${level}`;

function releasedHint(question: Question, level: TeachingHintLevel, row: Record<string, unknown>): TeachingHintResponse {
  const receipt = mapOpeningStudyExposure(row), anchor = receipt.contextAnchor, full = level === 4;
  if (!receipt.releasedAt || anchor.attemptId !== question.attemptId || anchor.courseId !== question.courseId
    || anchor.itemVersionId !== question.itemVersionId || anchor.activityId !== question.activityId
    || anchor.blockId !== question.blockId || anchor.contentVersion !== question.contentVersion
    || anchor.purpose !== (full ? "history_solution" : "learning_help")
    || receipt.origin !== (full ? "history_solution" : "assistant") || receipt.supportDomain === "language"
    || row.kind !== (full ? "solution" : "hint") || row.level !== (full ? "revealed" : "hinted")) {
    throw learningError("CONFLICT", "已释放提示的题目回执已改变，请重新读取原作答。");
  }
  const { text, hintStage } = hintContent(question, level);
  if (hintStage === null && (receipt.hintStage !== null || receipt.initiatedBy !== "user")) {
    throw learningError("CONFLICT", "已释放提示的题目回执已改变，请重新读取原作答。");
  }
  return teachingHintResponseSchema.parse({ attemptId: question.attemptId, level, text, exposureReceipt: receipt,
    referenceSourceId: full ? question.referenceSourceId : null });
}

async function release(tx: TransactionSql, scope: Scope, question: Question, level: TeachingHintLevel, hintStage: TeachingHintLevel | null = level) {
  const full = level === 4;
  const generated = await generateOpeningStudyExposure(tx, scope, {
    releaseKey: releaseKey(question.attemptId, level),
    contextAnchor: { attemptId: question.attemptId, itemVersionId: question.itemVersionId, courseId: question.courseId,
      activityId: question.activityId, blockId: question.blockId, contentVersion: question.contentVersion,
      purpose: full ? "history_solution" : "learning_help" },
    sessionId: question.sessionId, origin: full ? "history_solution" : "assistant",
    kind: full ? "solution" : "hint", level: full ? "revealed" : "hinted", supportDomain: "unknown",
    hintStage, initiatedBy: "user",
  });
  return releaseOpeningStudyExposure(tx, scope, generated.id);
}

/** Existing answer-key readers share level-four qualification and the same release key. */
export async function readOpeningTeachingAnswerKey(tx: TransactionSql, scope: Scope,
  activityId: string, blockId: string, attemptId: string): Promise<TeachingAnswerKey> {
  const question = await readQuestion(tx, scope, { activityId, blockId, attemptId }, true);
  if (question.answer) await release(tx, scope, question, 4);
  return { answer: question.answer, referenceSourceId: question.referenceSourceId };
}

export function createOpeningTeachingHintRepository(sql: Sql) {
  return {
    readReleased: (scope: Scope, input: { attemptId: string }): Promise<TeachingHintResponse[]> => sql.begin(async tx => {
      const question = await readQuestion(tx, scope, input, false, true);
      const levels = [1, 2, 3, 4] as const;
      const rows = await tx`SELECT * FROM opening_help_exposures WHERE workspace_id=${scope.workspaceId}
        AND owner_user_id=${scope.ownerUserId} AND attempt_id=${input.attemptId} AND released_at IS NOT NULL
        AND release_key=ANY(${levels.map(level => releaseKey(input.attemptId, level))}::text[]) FOR SHARE`;
      const activeRows = rows.filter(row => row.released_at != null && row.delivered !== false);
      return levels.flatMap(level => {
        if (level === 4 && !question.submitted) return [];
        const row = activeRows.find(row => row.release_key === releaseKey(input.attemptId, level));
        return row ? [releasedHint(question, level, row)] : [];
      });
    }) as Promise<TeachingHintResponse[]>,
    read: (scope: Scope, input: { attemptId: string; level: TeachingHintLevel }): Promise<TeachingHintResponse> => sql.begin(async tx => {
      const question = await readQuestion(tx, scope, input, input.level === 4);
      const { text, hintStage } = hintContent(question, input.level);
      if (input.level !== 4) {
        const rows = await tx`SELECT * FROM opening_help_exposures WHERE workspace_id=${scope.workspaceId}
          AND owner_user_id=${scope.ownerUserId} AND attempt_id=${input.attemptId} AND released_at IS NOT NULL
          AND release_key=ANY(${PROGRESSIVE_LEVELS.map(level => releaseKey(input.attemptId, level))}::text[]) FOR SHARE`;
        const activeRows = rows.filter(row => row.released_at != null && row.delivered !== false);
        const existing = activeRows.find(row => row.release_key === releaseKey(input.attemptId, input.level));
        if (existing) {
          return releasedHint(question, input.level, existing);
        }
        if (hintStage === null && question.submitted) {
          throw learningError("CONFLICT", "本次作答已提交，无法再退出本次独立验证。");
        }
        if (hintStage !== null) {
          let maxReleased = 0;
          const releasedStageSet = new Set<number>();
          for (const row of activeRows) {
            for (const level of PROGRESSIVE_LEVELS) {
              if (row.release_key === releaseKey(input.attemptId, level)) {
                if (row.hint_stage === null && row.initiated_by === "user") continue;
                releasedStageSet.add(level);
                if (level > maxReleased) maxReleased = level;
              }
            }
          }
          const firstUnreleased = PROGRESSIVE_LEVELS.find(level => !releasedStageSet.has(level));
          if (input.level !== maxReleased + 1 && input.level !== firstUnreleased) {
            throw learningError("CONFLICT", "请按顺序逐级查看提示（L1 → L2 → L3），不能跳级获取提示。");
          }
        }
      }
      const exposureReceipt = await release(tx, scope, question, input.level, hintStage);
      return { attemptId: input.attemptId, level: input.level, text, exposureReceipt,
        referenceSourceId: input.level === 4 ? question.referenceSourceId : null };
    }) as Promise<TeachingHintResponse>,
  };
}
