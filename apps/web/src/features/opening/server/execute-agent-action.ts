import "server-only";
import { randomUUID } from "node:crypto";
import type { JSONValue, Sql, TransactionSql } from "postgres";
import {
  discoverA2aAgent,
  ProtocolBridgeNetworkError,
  readMcpMaterial,
  sendA2aMaterialTask,
} from "@aistudy/ai";
import {
  agentAppActionSchema,
  protocolBridgeEncryptedTokenSchema,
  type AgentAppAction,
  type AgentRunSnapshot,
} from "@aistudy/contracts";
import { applyExplanationProfilePatch, extractExplanationDirectives } from "@aistudy/domain/opening/ai-policy";
import {
  createCardRepository,
  createCourseMembershipRepository,
  createIdentityRepository,
  createLibraryRepository,
  createOpeningAiSettingsRepository,
  createOpeningKnowledgeRepository,
  CredentialVaultError,
  decryptProtocolBridgeToken,
  type OpeningScope,
} from "@aistudy/database";
import type { Principal } from "../../../lib/authorization";
import {
  addMembershipForPrincipal,
  createCourseForPrincipal,
  createDocumentForPrincipal,
  updateDocumentForPrincipal,
  type AuthRuntime,
} from "../../auth/service";
import { saveCaptureSource } from "../imports-text/capture-source";
import { prepareCapture } from "../imports-text/markdown";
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

function conflictError(message: string) {
  return Object.assign(new Error(message), { code: "CONFLICT" });
}

function notFoundError(message: string) {
  return Object.assign(new Error(message), { code: "NOT_FOUND" });
}

function validationError(message: string) {
  return Object.assign(new Error(message), { code: "VALIDATION" });
}

function markdownToBlocks(content: string): Array<{ id: string; type: string; content: Record<string, unknown> }> {
  const sections = content.split(/\r?\n(?=#{1,3}\s+)/u).map(part => part.trim()).filter(Boolean);
  const blocks: Array<{ id: string; type: string; content: Record<string, unknown> }> = [];
  for (const section of sections) {
    const match = /^(#{1,3})\s+([^\n]+)(?:\r?\n([\s\S]*))?$/u.exec(section);
    if (match) {
      blocks.push({ id: randomUUID(), type: "heading", content: { text: match[2]!.trim(), level: match[1]!.length } });
      const body = match[3]?.trim();
      if (body) blocks.push({ id: randomUUID(), type: "paragraph", content: { text: body } });
    } else {
      blocks.push({ id: randomUUID(), type: "paragraph", content: { text: section } });
    }
  }
  return blocks.length ? blocks : [{ id: randomUUID(), type: "paragraph", content: { text: content.trim() } }];
}

async function fetchExternalMaterial(
  scope: OpeningScope,
  connector: Record<string, unknown>,
  action: Extract<AgentAppAction, { kind: "import_external_material" }>,
): Promise<{ title: string; markdown: string }> {
  const endpointRaw = typeof connector.endpointUrl === "string" ? connector.endpointUrl.trim() : "";
  if (!endpointRaw) throw validationError("该外部资料源缺少有效的 HTTPS 地址。");
  const defaultTitle =
    typeof connector.label === "string" && connector.label.trim()
      ? `${connector.label.trim()} 导入`
      : "外部资料导入";

  let bearerToken: string | undefined;
  const parsedToken = protocolBridgeEncryptedTokenSchema.safeParse(connector.encryptedToken);
  if (parsedToken.success) {
    try {
      bearerToken = decryptProtocolBridgeToken({
        workspaceId: scope.workspaceId,
        connectorId: String(connector.id),
        token: parsedToken.data,
      });
    } catch (error) {
      if (error instanceof CredentialVaultError) {
        throw conflictError("连接凭据解密失败，请在设置中重新配置该外部资料源。");
      }
      throw error;
    }
  }

  try {
    if (action.mode === "mcp_resource") {
      return await readMcpMaterial(
        endpointRaw,
        { mode: "resource", uri: action.target, title: defaultTitle },
        bearerToken,
      );
    }
    if (action.mode === "mcp_tool") {
      return await readMcpMaterial(
        endpointRaw,
        {
          mode: "tool",
          toolName: action.target,
          args: action.prompt ? { query: action.prompt } : undefined,
          title: defaultTitle,
        },
        bearerToken,
      );
    }
    const card = await discoverA2aAgent(endpointRaw, bearerToken);
    return await sendA2aMaterialTask(
      card.serviceUrl,
      {
        prompt: action.prompt ? `${action.target}\n\n${action.prompt}` : action.target,
        title: defaultTitle,
      },
      bearerToken,
    );
  } catch (error) {
    if (error instanceof ProtocolBridgeNetworkError) {
      if (error.code === "BLOCKED_ENDPOINT") throw validationError(error.message);
      throw conflictError(error.message);
    }
    throw error;
  }
}

async function ensureCourseOwned(tx: Sql | TransactionSql, workspaceId: string, courseId: string): Promise<{ id: string; title: string }> {
  const [course] = await tx`
    SELECT id, title FROM courses
    WHERE id = ${courseId}::uuid AND workspace_id = ${workspaceId}
    LIMIT 1`;
  if (!course) throw notFoundError("未找到对应课程。");
  return { id: String(course.id), title: String(course.title) };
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

  let prefetchedExternal: { title: string; markdown: string } | null = null;
  if (action.kind === "import_external_material") {
    const precheck = await sql.begin(async tx => {
      const [preJob] = await tx`
        SELECT j.result
        FROM opening_jobs j
        WHERE j.id = ${stepJobId}
          AND j.workspace_id = ${scope.workspaceId}
          AND j.owner_user_id = ${scope.ownerUserId}
        LIMIT 1`;
      const preResult = (preJob?.result && typeof preJob.result === "object" && !Array.isArray(preJob.result)
        ? preJob.result
        : {}) as Record<string, unknown>;
      const preExecuted = (preResult.executedAppActions && typeof preResult.executedAppActions === "object" && !Array.isArray(preResult.executedAppActions)
        ? preResult.executedAppActions
        : {}) as Record<string, unknown>;
      if (parseCachedReceipt(preExecuted[action.id])) {
        return { cached: true as const, connector: undefined };
      }
      if (action.courseId) await ensureCourseOwned(tx, scope.workspaceId, action.courseId);
      const [prefsRow] = await tx`
        SELECT ai_settings->'protocolBridge'->'connectors' AS connectors
        FROM workspace_preferences
        WHERE workspace_id = ${scope.workspaceId}
        LIMIT 1`;
      const connectors = Array.isArray(prefsRow?.connectors) ? prefsRow.connectors : [];
      const connector = connectors.find(item =>
        item && typeof item === "object" && !Array.isArray(item)
        && (item as Record<string, unknown>).id === action.connectorId
        && (item as Record<string, unknown>).enabled !== false,
      ) as Record<string, unknown> | undefined;
      if (!connector) {
        throw notFoundError("未找到该外部资料源连接，请先在设置中连接 MCP 或 A2A 资料源。");
      }
      return { cached: false as const, connector };
    });
    if (!precheck.cached) {
      prefetchedExternal = await fetchExternalMaterial(scope, precheck.connector, action);
    }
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
    } else if (action.kind === "update_course") {
      await ensureCourseOwned(tx, scope.workspaceId, action.courseId);
      const setArchived = action.archived !== undefined;
      await tx`
        UPDATE courses
        SET title = COALESCE(${action.title ?? null}, title),
            description = COALESCE(${action.description ?? null}, description),
            archived_at = CASE WHEN ${setArchived} THEN ${action.archived ? tx`now()` : tx`NULL`} ELSE archived_at END,
            updated_at = now()
        WHERE id = ${action.courseId}::uuid AND workspace_id = ${scope.workspaceId}`;
      href = action.archived ? "/opening/courses" : `/opening/courses/${action.courseId}/study`;
      message = action.archived ? "课程已归档" : "课程信息已更新";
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
    } else if (action.kind === "detach_material_from_course") {
      await ensureCourseOwned(tx, scope.workspaceId, action.courseId);
      await txRuntime.courses.removeAssetMembership({
        workspaceId: scope.workspaceId,
        courseId: action.courseId,
        assetType: "source",
        assetId: action.sourceId,
      });
      reconcileCourseId = action.courseId;
      href = `/opening/courses/${action.courseId}/study`;
      message = "资料已从课程移出";
    } else if (action.kind === "set_material_purpose") {
      const [membership] = await tx`
        SELECT id, purpose
        FROM course_asset_memberships
        WHERE workspace_id = ${scope.workspaceId}
          AND course_id = ${action.courseId}::uuid
          AND asset_type = 'source'
          AND asset_id = ${action.sourceId}::uuid
        FOR UPDATE`;
      if (!membership) throw notFoundError("课程中未找到该资料。");
      if (membership.purpose === "mock_exam") {
        throw conflictError("模拟考资料受防剧透保护，不能降级为普通资料用途。");
      }
      await tx`
        UPDATE course_asset_memberships
        SET purpose = ${action.purpose}, updated_at = now()
        WHERE id = ${String(membership.id)}::uuid AND workspace_id = ${scope.workspaceId}`;
      reconcileCourseId = action.courseId;
      href = `/opening/courses/${action.courseId}/study`;
      message = "资料用途已更新";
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
    } else if (action.kind === "upsert_course_goal") {
      const course = await ensureCourseOwned(tx, scope.workspaceId, action.courseId);
      const [existing] = await tx`
        SELECT id FROM course_goals
        WHERE workspace_id = ${scope.workspaceId}
          AND course_id = ${action.courseId}::uuid
          AND archived_at IS NULL
        ORDER BY active DESC, priority DESC, updated_at DESC
        LIMIT 1
        FOR UPDATE`;
      let goalId: string;
      if (existing) {
        goalId = String(existing.id);
        await tx`
          UPDATE course_goals
          SET target_date = COALESCE(${action.targetDate ?? null}::date, target_date),
              exam_date = COALESCE(${action.targetDate ?? null}::date, exam_date),
              weekly_minutes = COALESCE(${action.weeklyMinutes ?? null}::integer, weekly_minutes),
              learning_mode = COALESCE(${action.learningMode ?? null}, learning_mode),
              success_criteria = COALESCE(${action.successCriteria ?? null}, success_criteria),
              lifecycle = 'active',
              active = true,
              revision = revision + 1,
              updated_at = now()
          WHERE id = ${goalId}::uuid AND workspace_id = ${scope.workspaceId}`;
        message = "课程学习目标已更新";
      } else {
        const kind = action.learningMode === "exam" ? "final-exam" : "custom";
        const [inserted] = await tx`
          INSERT INTO course_goals (
            workspace_id, course_id, kind, title, abilities, strategy_version,
            active, exam_date, target_date, weekly_minutes, learning_mode,
            success_criteria, lifecycle, client_key
          ) VALUES (
            ${scope.workspaceId}, ${action.courseId}::uuid, ${kind}, ${`${course.title} 学习目标`},
            ${tx.json({})}::jsonb, 'agent-v1',
            true, ${action.targetDate ?? null}::date, ${action.targetDate ?? null}::date,
            ${action.weeklyMinutes ?? 0}::integer, ${action.learningMode ?? "auto"},
            ${action.successCriteria ?? ""}, 'active', ${`agent-goal:${run.id}:${action.id}`}
          )
          RETURNING id`;
        goalId = String(inserted!.id);
        message = "课程学习目标已创建";
      }
      await tx`
        INSERT INTO course_goal_links (workspace_id, goal_id, course_id)
        VALUES (${scope.workspaceId}, ${goalId}::uuid, ${action.courseId}::uuid)
        ON CONFLICT DO NOTHING`;
      createdIds.push(goalId);
      href = `/opening/courses/${action.courseId}/study`;
    } else if (action.kind === "import_text_material") {
      if (action.courseId) await ensureCourseOwned(tx, scope.workspaceId, action.courseId);
      const prepared = prepareCapture({ title: action.title, content: action.content });
      const saved = await saveCaptureSource(
        txSql,
        principal,
        prepared,
        `agent-import:${run.id}:${action.id}`,
        action.scheduleNextDayRetell ?? false,
        action.courseId ?? null,
      );
      createdIds.push(saved.sourceId);
      if (action.courseId) {
        const [exists] = await tx`
          SELECT id FROM course_asset_memberships
          WHERE workspace_id = ${scope.workspaceId} AND course_id = ${action.courseId}::uuid
            AND asset_type = 'source' AND asset_id = ${saved.sourceId}::uuid LIMIT 1`;
        if (!exists) {
          await addMembershipForPrincipal(txRuntime, principal, action.courseId, {
            assetType: "source",
            assetId: saved.sourceId,
            role: "core",
            visibility: "private",
          });
        }
        reconcileCourseId = action.courseId;
      }
      href = action.courseId ? `/opening/courses/${action.courseId}/study` : "/opening/library";
      message = "资料已导入";
    } else if (action.kind === "import_external_material") {
      if (action.courseId) await ensureCourseOwned(tx, scope.workspaceId, action.courseId);
      const fetched = prefetchedExternal ?? await (async () => {
        const [prefsRow] = await tx`
          SELECT ai_settings->'protocolBridge'->'connectors' AS connectors
          FROM workspace_preferences
          WHERE workspace_id = ${scope.workspaceId}
          LIMIT 1`;
        const connectors = Array.isArray(prefsRow?.connectors) ? prefsRow.connectors : [];
        const connector = connectors.find(item =>
          item && typeof item === "object" && !Array.isArray(item)
          && (item as Record<string, unknown>).id === action.connectorId
          && (item as Record<string, unknown>).enabled !== false,
        ) as Record<string, unknown> | undefined;
        if (!connector) {
          throw notFoundError("未找到该外部资料源连接，请先在设置中连接 MCP 或 A2A 资料源。");
        }
        return fetchExternalMaterial(scope, connector, action);
      })();
      const prepared = prepareCapture({
        title: fetched.title,
        content: fetched.markdown,
      });
      const saved = await saveCaptureSource(
        txSql,
        principal,
        prepared,
        `agent-ext-import:${run.id}:${action.id}`,
        false,
        action.courseId ?? null,
      );
      createdIds.push(saved.sourceId);
      if (action.courseId) {
        const [exists] = await tx`
          SELECT id FROM course_asset_memberships
          WHERE workspace_id = ${scope.workspaceId} AND course_id = ${action.courseId}::uuid
            AND asset_type = 'source' AND asset_id = ${saved.sourceId}::uuid LIMIT 1`;
        if (!exists) {
          await addMembershipForPrincipal(txRuntime, principal, action.courseId, {
            assetType: "source",
            assetId: saved.sourceId,
            role: "core",
            visibility: "private",
          });
        }
        reconcileCourseId = action.courseId;
      }
      href = action.courseId ? `/opening/courses/${action.courseId}/study` : "/opening/library";
      message = "外部资料已导入";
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
    } else if (action.kind === "update_review_card") {
      const existingCard = await txRuntime.cards.getCard({
        workspaceId: scope.workspaceId,
        cardId: action.cardId,
      });
      if (existingCard.ownerUserId !== scope.ownerUserId) {
        throw notFoundError("未找到对应的复习卡片。");
      }
      const contentChanged = action.front !== undefined || action.back !== undefined;
      const updated = await tx`
        UPDATE cards
        SET front = COALESCE(${action.front ?? null}, front),
            back = COALESCE(${action.back ?? null}, back),
            archived = COALESCE(${action.archived ?? null}::boolean, archived),
            content_version = content_version + ${contentChanged ? 1 : 0},
            updated_at = now()
        WHERE id = ${action.cardId}::uuid
          AND workspace_id = ${scope.workspaceId}
          AND owner_user_id = ${scope.ownerUserId}
        RETURNING id`;
      if (!updated.length) throw notFoundError("未找到对应的复习卡片。");
      createdIds.push(action.cardId);
      href = "/opening/review";
      message = action.archived ? "复习卡片已归档" : "复习卡片已更新";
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
    } else if (action.kind === "append_study_note") {
      const existingDoc = await txRuntime.library.getDocument({
        workspaceId: scope.workspaceId,
        documentId: action.noteId,
      });
      const appendedBlocks = [
        ...existingDoc.blocks.map(block => ({ id: block.id, type: block.type, content: block.content })),
        ...(action.heading ? [{ id: randomUUID(), type: "heading", content: { text: action.heading, level: 2 } }] : []),
        { id: randomUUID(), type: "paragraph", content: { text: action.content } },
      ];
      await updateDocumentForPrincipal(txRuntime, principal, action.noteId, {
        blocks: appendedBlocks,
        expectedRevisionNumber: existingDoc.currentRevisionNumber,
        reason: "agent-append",
      });
      createdIds.push(action.noteId);
      href = `/opening/library/${action.noteId}`;
      message = "内容已追加到笔记";
    } else if (action.kind === "compile_formula_sheet") {
      const document = await createDocumentForPrincipal(txRuntime, principal, {
        title: action.title,
        lifecycle: "confirmed",
        blocks: markdownToBlocks(action.content),
      });
      createdIds.push(document.id);
      if (action.courseId) {
        await addMembershipForPrincipal(txRuntime, principal, action.courseId, {
          assetType: "document",
          assetId: document.id,
          role: "reference",
          visibility: "private",
        });
      }
      href = `/opening/library/${document.id}`;
      message = "公式与易错点速查表已生成";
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
    } else if (action.kind === "update_study_task") {
      const [taskRow] = await tx`
        SELECT id, status, version FROM opening_tasks
        WHERE id = ${action.taskId}::uuid
          AND workspace_id = ${scope.workspaceId}
          AND owner_user_id = ${scope.ownerUserId}
        LIMIT 1`;
      if (!taskRow) throw notFoundError("未找到对应的学习任务。");
      if (action.completed !== undefined) {
        const targetStatus = action.completed ? "done" : "pending";
        if (taskRow.status !== targetStatus) {
          await getPlanService(txSql).updateTaskStatus(scope, action.taskId, {
            status: targetStatus,
            expectedVersion: Number(taskRow.version),
            at: new Date().toISOString(),
          });
        }
      }
      if (action.title !== undefined || action.minutes !== undefined) {
        await tx`
          UPDATE opening_tasks
          SET title = COALESCE(${action.title ?? null}, title),
              minutes = COALESCE(${action.minutes ?? null}::integer, minutes),
              version = version + 1,
              updated_at = now()
          WHERE id = ${action.taskId}::uuid
            AND workspace_id = ${scope.workspaceId}
            AND owner_user_id = ${scope.ownerUserId}`;
      }
      createdIds.push(action.taskId);
      href = "/opening/today";
      message = action.completed ? "学习任务已完成" : "学习任务已更新";
    } else if (action.kind === "schedule_weak_skill_drill") {
      // Dual-Mastery Zero-Pollution: schedule blind drill task + spoiler-free prompt note only.
      // Never write to opening_learning_observations or independent mastery stability.
      const task = await getPlanService(txSql).createTaskWithOutcome(scope, {
        title: `薄弱点盲测：${action.skillTitle}`.slice(0, 240),
        minutes: action.minutes ?? 20,
        dueAt: null,
        priority: 1,
        candidateId: null,
        clientKey: `agent-drill:${run.id}:${action.id}`,
        courseId: action.courseId ?? null,
        origin: "manual",
      });
      const drillDoc = await createDocumentForPrincipal(txRuntime, principal, {
        title: `薄弱点盲测：${action.skillTitle}`.slice(0, 240),
        lifecycle: "confirmed",
        blocks: [
          { id: randomUUID(), type: "heading", content: { text: action.skillTitle, level: 2 } },
          { id: randomUUID(), type: "paragraph", content: { text: action.drillPrompt } },
        ],
      });
      if (action.courseId) {
        await addMembershipForPrincipal(txRuntime, principal, action.courseId, {
          assetType: "document",
          assetId: drillDoc.id,
          role: "optional",
          visibility: "private",
        });
      }
      createdIds.push(task.task.id, drillDoc.id);
      href = "/opening/today";
      message = "已安排薄弱点盲测练习";
    } else if (action.kind === "save_memory") {
      const memory = await createOpeningMemoryService(txSql).propose(principal, {
        text: action.text,
        sourceTurnIds: [run.sourceTurnId],
        courseId: action.courseId ?? null,
      });
      createdIds.push(memory.id);
      href = "/opening/settings/learning";
      message = "已保存为待确认记忆";
    } else if (action.kind === "update_explanation_profile") {
      const nowIso = new Date().toISOString();
      const extracted = extractExplanationDirectives({
        userMessage: action.directiveText,
        domainScope: "global",
        nowIso,
      });
      if (extracted.blockedRedlineReason) {
        throw conflictError(extracted.blockedRedlineReason);
      }
      if (!extracted.profilePatch) {
        throw validationError("未识别到可持久化的讲解偏好指令。");
      }
      await createOpeningAiSettingsRepository(txSql).patchExplanationProfile(
        scope,
        prev => applyExplanationProfilePatch(prev, extracted.profilePatch!, nowIso),
      );
      href = "/opening/settings/learning";
      message = extracted.receiptSummary ?? "讲解偏好已更新";
    } else if (action.kind === "export_workspace_data") {
      const query = new URLSearchParams({ format: action.format });
      if (action.courseId) query.set("courseId", action.courseId);
      href = `/opening/settings/export?${query.toString()}`;
      message = "已准备导出页面";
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
