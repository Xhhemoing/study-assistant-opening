import { randomUUID } from "node:crypto";
import { agentAppActionExecuteSchema, agentAppActionSchema, type AgentAppAction } from "@aistudy/contracts";
import { addMembershipForPrincipal, createCourseForPrincipal, createDocumentForPrincipal } from "../../../../../../features/auth/service";
import { createCardForPrincipal } from "../../../../../../features/review/review-service";
import { getAuthRuntime } from "../../../../../../server/runtime";
import { requireOpeningScope, getPlanService } from "../../../../../../features/opening/runtime";
import { createOpeningMemoryService } from "../../../../../../features/opening/memory/memory-service";
import { readOpeningJsonBody } from "../../../../../../features/opening/request-body";
import { agentRunErrorResponse, getAgentRunService, requestAgentCorrelationId } from "../../../../../../features/opening/agent-runs/http";
import { cookieAuthBaseUrl } from "../../../../../../middleware";
import { isAllowedCookieAuthOrigin } from "../../../../../../features/opening/access-policy";
import type { Sql } from "postgres";

function slugFor(): string {
  return `course-${randomUUID().slice(0, 8)}`;
}

function findAction(
  run: Awaited<ReturnType<ReturnType<typeof getAgentRunService>["getRun"]>>["run"],
  actionId: string,
): AgentAppAction {
  for (const step of run.steps) {
    if (step.state !== "succeeded" || !step.result?.appActions) continue;
    const action = step.result.appActions.find(candidate => candidate.id === actionId);
    if (action) return agentAppActionSchema.parse(action);
  }
  throw new Error("该操作已经过期或未获验证，请重新运行学习任务。");
}

async function assertSourcesAllowed(sql: Sql, workspaceId: string, sourceIds: string[]): Promise<void> {
  if (!sourceIds.length) return;
  const uniqueIds = [...new Set(sourceIds)];
  const rows = await sql`
    SELECT s.id
    FROM opening_sources s
    WHERE s.workspace_id = ${workspaceId}
      AND s.id = ANY(${uniqueIds}::uuid[])
      AND NOT EXISTS (
        SELECT 1 FROM opening_privacy_exclusions e
        WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
      )
  `;
  if (rows.length !== uniqueIds.length) {
    throw new Error("所选资料已不可用或已移出当前工作区，请重新运行学习任务。");
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  let correlationId: string | null = null;
  try {
    correlationId = requestAgentCorrelationId(request);
    const baseUrl = cookieAuthBaseUrl(process.env, new URL(request.url).origin);
    if (!baseUrl || !isAllowedCookieAuthOrigin(request.headers.get("origin"), baseUrl) || request.headers.get("sec-fetch-site") === "cross-site") {
      return Response.json({ error: { code: "FORBIDDEN", message: "Same-origin Origin required" } }, { status: 403 });
    }
    const { principal, scope, sql } = await requireOpeningScope(request);
    const { id } = await context.params;
    const input = agentAppActionExecuteSchema.parse(await readOpeningJsonBody(request, 32_768));
    const result = await getAgentRunService(sql).getRun(scope, id);
    const action = findAction(result.run, input.actionId);
    const runtime = getAuthRuntime();
    const createdIds: string[] = [];
    let href: string | undefined;
    let message = "操作已完成";

    if (action.kind === "create_course") {
      const course = await createCourseForPrincipal(runtime, principal, { title: action.title, slug: slugFor(), description: action.goal });
      createdIds.push(course.id);
      href = `/opening/courses/${course.id}/study`;
      message = "课程已创建";
    } else if (action.kind === "attach_material_to_course") {
      await assertSourcesAllowed(sql, scope.workspaceId, [action.sourceId]);
      await addMembershipForPrincipal(runtime, principal, action.courseId, {
        assetType: "source",
        assetId: action.sourceId,
        role: action.role ?? "core",
        visibility: "private",
      });
      href = `/opening/courses/${action.courseId}/study`;
      message = "资料已归入课程";
    } else if (action.kind === "organize_course_from_materials") {
      await assertSourcesAllowed(sql, scope.workspaceId, action.sourceIds);
      const course = await createCourseForPrincipal(runtime, principal, { title: action.title, slug: slugFor(), description: action.goal });
      createdIds.push(course.id);
      for (const sourceId of action.sourceIds) {
        await addMembershipForPrincipal(runtime, principal, course.id, {
          assetType: "source",
          assetId: sourceId,
          role: "core",
          visibility: "private",
        });
      }
      href = `/opening/courses/${course.id}/study`;
      message = "课程已创建，资料已归入";
    } else if (action.kind === "create_review_cards") {
      for (const card of action.cards) {
        const created = await createCardForPrincipal(runtime, principal, { front: card.front, back: card.back, courseId: action.courseId });
        createdIds.push(created.card.id);
      }
      href = "/opening/review";
      message = `已保存 ${action.cards.length} 张复习卡`;
    } else if (action.kind === "create_study_note") {
      const document = await createDocumentForPrincipal(runtime, principal, {
        title: action.title,
        lifecycle: "confirmed",
        blocks: [{ id: randomUUID(), type: "paragraph", content: { text: action.content } }],
      });
      createdIds.push(document.id);
      if (action.courseId) {
        await addMembershipForPrincipal(runtime, principal, action.courseId, {
          assetType: "document",
          assetId: document.id,
          role: "core",
          visibility: "private",
        });
      }
      href = `/opening/library/${document.id}`;
      message = "笔记已保存到知识库";
    } else if (action.kind === "create_study_task") {
      const task = await getPlanService(sql).createTaskWithOutcome(scope, {
        title: action.title,
        minutes: action.minutes ?? 25,
        dueAt: action.dueDate ?? null,
        priority: 0,
        candidateId: null,
        clientKey: `agent-action:${id}:${action.id}`,
        courseId: action.courseId ?? null,
        origin: "agent",
      });
      createdIds.push(task.task.id);
      href = "/opening/today";
      message = "已加入今日计划";
    } else if (action.kind === "save_memory") {
      const memory = await createOpeningMemoryService(sql).propose(principal, {
        text: action.text,
        sourceTurnIds: [],
        courseId: action.courseId ?? null,
      });
      createdIds.push(memory.id);
      href = "/opening/settings/learning";
      message = "已保存为待确认记忆";
    } else {
      href = action.href;
      message = "已打开目标页面";
    }

    return Response.json(
      { ok: true, message, ...(href ? { href } : {}), ...(createdIds.length ? { createdIds } : {}) },
      { headers: { "Cache-Control": "no-store", "x-request-id": correlationId } },
    );
  } catch (error) {
    if (error instanceof Error && (error.message.includes("过期或未获验证") || error.message.includes("已不可用或已移出"))) {
      return agentRunErrorResponse(Object.assign(new Error(error.message), { code: "CONFLICT" }), correlationId);
    }
    return agentRunErrorResponse(error, correlationId);
  }
}
