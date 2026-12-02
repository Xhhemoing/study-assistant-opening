import "server-only";
import { randomUUID } from "node:crypto";
import type { JSONValue, Sql, TransactionSql } from "postgres";
import { agentAppActionSchema, type AgentAppAction, type AgentRunSnapshot } from "@aistudy/contracts";
import {
  createCardRepository,
  createCourseMembershipRepository,
  createIdentityRepository,
  createLibraryRepository,
  createOpeningKnowledgeRepository,
  type OpeningScope,
} from "@aistudy/database";
import type { Principal } from "../../../lib/authorization";
import {
  addMembershipForPrincipal,
  createCourseForPrincipal,
  createDocumentForPrincipal,
  type AuthRuntime,
} from "../../auth/service";
import { createCardForPrincipal } from "../../review/review-service";
import { getPlanService } from "../runtime";
import { createOpeningMemoryService } from "../memory/memory-service";

export type ExecutedAgentActionReceipt = {
  ok: true;
  message: string;
  href?: string;
  createdIds?: string[];
  replayed?: boolean;
};

function transactionSql(tx: TransactionSql): Sql {
  return new Proxy(tx, {
    get(target, key, receiver) {
      if (key === "begin") {
        return (run: (nested: TransactionSql) => Promise<unknown>) => target.savepoint(run);
      }
      return Reflect.get(target, key, receiver);
    },
  }) as unknown as Sql;
}

function slugFor(): string {
  return `course-${randomUUID().slice(0, 8)}`;
}

function findVerifiedAction(run: AgentRunSnapshot, actionId: string): { stepJobId: string; action: AgentAppAction } {
  for (const step of run.steps) {
    if (step.state !== "succeeded" || !step.result?.appActions) continue;
    const action = step.result.appActions.find(candidate => candidate.id === actionId);
    if (action) return { stepJobId: step.jobId, action: agentAppActionSchema.parse(action) };
  }
  throw Object.assign(new Error("该操作已经过期或未获验证，请重新运行学习任务。"), { code: "CONFLICT" });
}

async function assertSourcesAllowed(tx: TransactionSql, workspaceId: string, sourceIds: string[]): Promise<string[]> {
  const uniqueIds = [...new Set(sourceIds)];
  if (!uniqueIds.length) return [];
  const rows = await tx`
    SELECT s.id
    FROM opening_sources s
    WHERE s.workspace_id = ${workspaceId}
      AND s.id = ANY(${uniqueIds}::uuid[])
      AND s.upload_state = 'uploaded'
      AND NOT EXISTS (
        SELECT 1 FROM opening_privacy_exclusions e
        WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM opening_source_versions v
        WHERE v.workspace_id = s.workspace_id
          AND v.source_id = s.id
          AND v.version = s.version
          AND v.availability <> 'available'
      )
      AND NOT EXISTS (
        SELECT 1 FROM course_asset_memberships em
        WHERE em.workspace_id = s.workspace_id
          AND em.asset_type = 'source'
          AND em.asset_id = s.id
          AND em.purpose = 'mock_exam'
      )
  `;
  if (rows.length !== uniqueIds.length) {
    throw Object.assign(new Error("所选资料已不可用或已移出当前工作区，请重新运行学习任务。"), { code: "CONFLICT" });
  }
  return uniqueIds;
}

function parseCachedReceipt(raw: unknown): ExecutedAgentActionReceipt | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.message !== "string") return null;
  return {
    ok: true,
    message: record.message,
    ...(typeof record.href === "string" ? { href: record.href } : {}),
    ...(Array.isArray(record.createdIds) && record.createdIds.every(item => typeof item === "string")
      ? { createdIds: record.createdIds }
      : {}),
    replayed: true,
  };
}

export async function executeVerifiedAgentAction(input: {
  sql: Sql;
  runtime: AuthRuntime;
  principal: Principal;
  scope: OpeningScope;
  run: AgentRunSnapshot;
  actionId: string;
}): Promise<ExecutedAgentActionReceipt> {
  const { sql, runtime, principal, scope, run, actionId } = input;
  const { stepJobId, action } = findVerifiedAction(run, actionId);

  if (action.kind === "open_route") {
    return { ok: true, message: "已打开目标页面", href: action.href };
  }

  let reconcileCourseId: string | null = null;
  const receipt = await sql.begin(async tx => {
    const [jobRow] = await tx`
      SELECT j.id, j.result
      FROM opening_jobs j
      JOIN agent_runs r
        ON r.id = j.run_id
       AND r.workspace_id = j.workspace_id
       AND r.user_id = j.owner_user_id
      JOIN workspaces w
        ON w.id = j.workspace_id
       AND w.owner_user_id = j.owner_user_id
      WHERE j.id = ${stepJobId}
        AND j.workspace_id = ${scope.workspaceId}
        AND j.owner_user_id = ${scope.ownerUserId}
        AND j.state = 'succeeded'
        AND r.id = ${run.id}
        AND r.revision = j.run_revision
        AND r.status <> 'cancelled'
        AND j.privacy_epoch = w.privacy_epoch
        AND r.privacy_epoch = w.privacy_epoch
      FOR UPDATE OF j
    `;
    if (!jobRow) {
      throw Object.assign(new Error("该操作已经过期或未获验证，请重新运行学习任务。"), { code: "CONFLICT" });
    }

    const currentResult = (jobRow.result && typeof jobRow.result === "object" && !Array.isArray(jobRow.result)
      ? jobRow.result
      : {}) as Record<string, unknown>;
    const executedMap = (currentResult.executedAppActions && typeof currentResult.executedAppActions === "object" && !Array.isArray(currentResult.executedAppActions)
      ? currentResult.executedAppActions
      : {}) as Record<string, unknown>;
    const cached = parseCachedReceipt(executedMap[action.id]);
    if (cached) return cached;

    const txSql = transactionSql(tx);
    const txRuntime: AuthRuntime = {
      ...runtime,
      sql: txSql,
      identity: createIdentityRepository(txSql),
      library: createLibraryRepository(txSql),
      courses: createCourseMembershipRepository(txSql),
      cards: createCardRepository(txSql),
    };

    const createdIds: string[] = [];
    let href: string | undefined;
    let message = "操作已完成";

    if (action.kind === "create_course") {
      const course = await createCourseForPrincipal(txRuntime, principal, {
        title: action.title,
        slug: slugFor(),
        description: action.goal,
      });
      createdIds.push(course.id);
      href = `/opening/courses/${course.id}/study`;
      message = "课程已创建";
    } else if (action.kind === "attach_material_to_course") {
      await assertSourcesAllowed(tx, scope.workspaceId, [action.sourceId]);
      await addMembershipForPrincipal(txRuntime, principal, action.courseId, {
        assetType: "source",
        assetId: action.sourceId,
        role: action.role ?? "core",
        visibility: "private",
      });
      reconcileCourseId = action.courseId;
      href = `/opening/courses/${action.courseId}/study`;
      message = "资料已归入课程";
    } else if (action.kind === "organize_course_from_materials") {
      const uniqueSourceIds = await assertSourcesAllowed(tx, scope.workspaceId, action.sourceIds);
      const course = await createCourseForPrincipal(txRuntime, principal, {
        title: action.title,
        slug: slugFor(),
        description: action.goal,
      });
      createdIds.push(course.id);
      for (const sourceId of uniqueSourceIds) {
        await addMembershipForPrincipal(txRuntime, principal, course.id, {
          assetType: "source",
          assetId: sourceId,
          role: "core",
          visibility: "private",
        });
      }
      reconcileCourseId = course.id;
      href = action.startLearning === false ? `/opening/courses/${course.id}` : `/opening/courses/${course.id}/study`;
      message = "课程已创建，资料已归入";
    } else if (action.kind === "create_review_cards") {
      for (const card of action.cards) {
        const created = await createCardForPrincipal(txRuntime, principal, {
          front: card.front,
          back: card.back,
          courseId: action.courseId,
        });
        createdIds.push(created.card.id);
      }
      href = "/opening/review";
      message = `已保存 ${action.cards.length} 张复习卡`;
    } else if (action.kind === "create_study_note") {
      const document = await createDocumentForPrincipal(txRuntime, principal, {
        title: action.title,
        lifecycle: "confirmed",
        blocks: [{ id: randomUUID(), type: "paragraph", content: { text: action.content } }],
      });
      createdIds.push(document.id);
      if (action.courseId) {
        await addMembershipForPrincipal(txRuntime, principal, action.courseId, {
          assetType: "document",
          assetId: document.id,
          role: "core",
          visibility: "private",
        });
      }
      href = `/opening/library/${document.id}`;
      message = "笔记已保存到知识库";
    } else if (action.kind === "create_study_task") {
      const task = await getPlanService(txSql).createTaskWithOutcome(scope, {
        title: action.title,
        minutes: action.minutes ?? 25,
        dueAt: action.dueDate ?? null,
        priority: 0,
        candidateId: null,
        clientKey: `agent-action:${run.id}:${action.id}`,
        courseId: action.courseId ?? null,
        origin: "manual",
      });
      createdIds.push(task.task.id);
      href = "/opening/today";
      message = "已加入今日计划";
    } else if (action.kind === "save_memory") {
      const memory = await createOpeningMemoryService(txSql).propose(principal, {
        text: action.text,
        sourceTurnIds: [run.sourceTurnId],
        courseId: action.courseId ?? null,
      });
      createdIds.push(memory.id);
      href = "/opening/settings/learning";
      message = "已保存为待确认记忆";
    }

    const storedReceipt = {
      message,
      ...(href ? { href } : {}),
      ...(createdIds.length ? { createdIds } : {}),
    };
    const nextResult = {
      ...currentResult,
      executedAppActions: {
        ...executedMap,
        [action.id]: storedReceipt,
      },
    };
    await tx`
      UPDATE opening_jobs
      SET result = ${tx.json(nextResult as JSONValue)}, updated_at = now()
      WHERE id = ${stepJobId}
        AND workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
    `;

    return { ok: true as const, ...storedReceipt };
  });

  // Trigger knowledge reconciliation outside the READ COMMITTED transaction so
  // readInKnowledgeSnapshot can run at its required REPEATABLE READ isolation.
  if (reconcileCourseId) {
    await createOpeningKnowledgeRepository(sql).reconcileCourseMaterials(scope, reconcileCourseId).catch(() => undefined);
  }
  return receipt;
}
