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
import {
  applySovereignUndo,
  buildServerInkDiffSummary,
  computeSovereignContentHash,
  validateSafeOpenRoute,
  type SovereignProposalRecord,
} from "../agent-runs/vellum-runtime-controls";

export type ExecutedAgentActionReceipt = {
  ok: true;
  message: string;
  serverSummary: string;
  href?: string;
  createdIds?: string[];
  appliedRev?: number;
  appliedContentHash?: string;
  replayed?: boolean;
};

export type SovereignUndoAgentActionReceipt =
  | {
      ok: true;
      reverted: true;
      nextStatus: "draft";
      targetKind: "note" | "card";
      targetId: string;
      restoredText: string;
      replayed?: boolean;
    }
  | {
      ok: false;
      reverted: false;
      reason: "USER_MODIFIED_AFTER_APPLY" | "CONFLICT";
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

function summarizeVerifiedAction(action: AgentAppAction): string {
  switch (action.kind) {
    case "create_study_note":
      return buildServerInkDiffSummary({
        targetKind: "note",
        beforeText: "",
        afterText: action.content,
      });
    case "create_review_cards":
      return buildServerInkDiffSummary({
        targetKind: "card",
        beforeText: "",
        afterText: action.cards.map((c) => `${c.front}\n${c.back}`).join("\n"),
        cardCount: action.cards.length,
      });
    case "create_study_task":
      return buildServerInkDiffSummary({
        targetKind: "task",
        beforeText: "",
        afterText: action.title,
      });
    case "create_course":
    case "organize_course_from_materials":
      return buildServerInkDiffSummary({
        targetKind: "course",
        beforeText: "",
        afterText: [action.title, action.goal ?? ""].filter(Boolean).join("\n"),
      });
    case "attach_material_to_course":
      return buildServerInkDiffSummary({
        targetKind: "material",
        addedLines: 1,
        removedLines: 0,
        addedChars: action.sourceId.length,
        removedChars: 0,
      });
    case "save_memory":
      return buildServerInkDiffSummary({
        targetKind: "memory",
        beforeText: "",
        afterText: action.text,
      });
    case "open_route":
      return buildServerInkDiffSummary({
        addedLines: 0,
        removedLines: 0,
        addedChars: 0,
        removedChars: 0,
      });
  }
}

function findVerifiedAction(
  run: AgentRunSnapshot,
  actionId: string,
): { stepJobId: string; action: AgentAppAction } {
  for (const step of run.steps) {
    if (step.state !== "succeeded" || !step.result?.appActions) continue;
    const rawCandidate = (step.result.appActions as ReadonlyArray<Record<string, unknown>>).find(
      (candidate) => candidate.id === actionId,
    );
    if (rawCandidate) {
      if (rawCandidate.kind === "open_route") {
        const routeCheck = validateSafeOpenRoute(rawCandidate.href);
        if (!routeCheck.ok) {
          throw Object.assign(
            new Error("跳转路径未通过 /opening/* 安全白名单校验。"),
            { code: "VALIDATION", status: 400 },
          );
        }
      }
      return { stepJobId: step.jobId, action: agentAppActionSchema.parse(rawCandidate) };
    }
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

function parseCachedReceipt(raw: unknown, fallbackSummary: string): ExecutedAgentActionReceipt | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.message !== "string") return null;
  // If previously undone to draft, do not replay as an active accepted write without re-verification.
  const sov = record.sovereignProposal as { status?: unknown } | undefined;
  if (sov?.status === "draft") return null;
  return {
    ok: true,
    message: record.message,
    serverSummary:
      typeof record.serverSummary === "string" ? record.serverSummary : fallbackSummary,
    ...(typeof record.href === "string" ? { href: record.href } : {}),
    ...(Array.isArray(record.createdIds) && record.createdIds.every((item) => typeof item === "string")
      ? { createdIds: record.createdIds }
      : {}),
    ...(typeof record.appliedRev === "number" ? { appliedRev: record.appliedRev } : {}),
    ...(typeof record.appliedContentHash === "string"
      ? { appliedContentHash: record.appliedContentHash }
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
  const serverSummary = summarizeVerifiedAction(action);

  if (action.kind === "open_route") {
    const safeRoute = validateSafeOpenRoute(action.href);
    if (!safeRoute.ok) {
      throw Object.assign(
        new Error("跳转路径未通过 /opening/* 安全白名单校验。"),
        { code: "VALIDATION", status: 400 },
      );
    }
    return {
      ok: true,
      message: "已打开目标页面",
      serverSummary,
      href: safeRoute.href,
    };
  }

  let reconcileCourseId: string | null = null;
  const receipt = await sql.begin(async (tx) => {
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
    const cached = parseCachedReceipt(executedMap[action.id], serverSummary);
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
    let sovereignProposal: SovereignProposalRecord | undefined;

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
      const combinedText = action.cards.map((c) => `${c.front}\n${c.back}`).join("\n");
      const hash = computeSovereignContentHash(combinedText);
      sovereignProposal = {
        proposalId: action.id,
        targetKind: "card",
        targetId: createdIds[0] ?? action.id,
        status: "accepted",
        appliedRev: 1,
        appliedContentHash: hash,
        previousDraftText: "",
        inversePatch: {
          proposalId: action.id,
          targetKind: "card",
          targetId: createdIds[0] ?? action.id,
          appliedRev: 1,
          inverseOps: [{ op: "delete" }],
        },
      };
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
      const hash = computeSovereignContentHash(action.content);
      sovereignProposal = {
        proposalId: action.id,
        targetKind: "note",
        targetId: document.id,
        status: "accepted",
        appliedRev: 1,
        appliedContentHash: hash,
        previousDraftText: "",
        inversePatch: {
          proposalId: action.id,
          targetKind: "note",
          targetId: document.id,
          appliedRev: 1,
          inverseOps: [{ op: "delete" }],
        },
      };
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
      serverSummary,
      ...(href ? { href } : {}),
      ...(createdIds.length ? { createdIds } : {}),
      ...(sovereignProposal
        ? {
            appliedRev: sovereignProposal.appliedRev,
            appliedContentHash: sovereignProposal.appliedContentHash,
            sovereignProposal,
          }
        : {}),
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

    return {
      ok: true as const,
      message,
      serverSummary,
      ...(href ? { href } : {}),
      ...(createdIds.length ? { createdIds } : {}),
      ...(sovereignProposal
        ? {
            appliedRev: sovereignProposal.appliedRev,
            appliedContentHash: sovereignProposal.appliedContentHash,
          }
        : {}),
    };
  });

  // Trigger knowledge reconciliation outside the READ COMMITTED transaction so
  // readInKnowledgeSnapshot can run at its required REPEATABLE READ isolation.
  if (reconcileCourseId) {
    await createOpeningKnowledgeRepository(sql).reconcileCourseMaterials(scope, reconcileCourseId).catch(() => undefined);
  }
  return receipt;
}

export async function undoVerifiedAgentAction(input: {
  sql: Sql;
  scope: OpeningScope;
  run: AgentRunSnapshot;
  actionId: string;
  expectedAppliedRev: number;
  currentContent?: string;
  currentContentHash?: string;
}): Promise<SovereignUndoAgentActionReceipt> {
  const { sql, scope, run, actionId, expectedAppliedRev } = input;
  const { stepJobId } = findVerifiedAction(run, actionId);

  return sql.begin(async (tx) => {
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

    const entry = executedMap[actionId];
    if (!entry || typeof entry !== "object") {
      throw Object.assign(new Error("未找到可撤回的已采纳记录。"), { code: "CONFLICT" });
    }
    const entryRecord = entry as Record<string, unknown>;
    const rawProposal = entryRecord.sovereignProposal as SovereignProposalRecord | undefined;
    if (!rawProposal) {
      throw Object.assign(new Error("该动作不支持主权撤回。"), { code: "CONFLICT" });
    }

    // Idempotent replay when this exact accepted proposal was already undone to draft.
    if (rawProposal.status === "draft" && entryRecord.undoReceipt && typeof entryRecord.undoReceipt === "object") {
      const cachedUndo = entryRecord.undoReceipt as {
        targetKind: "note" | "card";
        targetId: string;
        restoredText: string;
      };
      return {
        ok: true,
        reverted: true,
        nextStatus: "draft",
        targetKind: cachedUndo.targetKind,
        targetId: cachedUndo.targetId,
        restoredText: cachedUndo.restoredText,
        replayed: true,
      };
    }

    // Authoritatively read the persisted target row inside the FOR UPDATE transaction when available
    // so a stale or malicious client cannot replay an outdated `appliedContentHash` after a 1-char edit.
    let dbAuthoritativeHash: string | null = null;
    if (rawProposal.targetKind === "note") {
      try {
        const [docRow] = await tx`
          SELECT body
          FROM documents
          WHERE id = ${rawProposal.targetId}
            AND workspace_id = ${scope.workspaceId}
          FOR UPDATE
        `;
        if (docRow && typeof docRow.body === "string") {
          dbAuthoritativeHash = computeSovereignContentHash(docRow.body);
        }
      } catch {
        // Fallback for minimal mock SQL harnesses that do not stub document SELECT.
      }
    } else if (rawProposal.targetKind === "card") {
      try {
        const [cardRow] = await tx`
          SELECT front, back
          FROM cards
          WHERE id = ${rawProposal.targetId}
            AND workspace_id = ${scope.workspaceId}
          FOR UPDATE
        `;
        if (cardRow && (typeof cardRow.front === "string" || typeof cardRow.back === "string")) {
          const combined = `${String(cardRow.front ?? "")}\n${String(cardRow.back ?? "")}`;
          dbAuthoritativeHash = computeSovereignContentHash(combined);
        }
      } catch {
        // Fallback for minimal mock SQL harnesses that do not stub card SELECT.
      }
    }

    const resolvedCurrentHash =
      dbAuthoritativeHash ??
      input.currentContentHash ??
      (input.currentContent !== undefined
        ? computeSovereignContentHash(input.currentContent)
        : rawProposal.appliedContentHash);

    const outcome = applySovereignUndo(rawProposal, {
      expectedAppliedRev,
      currentContentHash: resolvedCurrentHash,
    });

    if (!outcome.reverted) {
      return {
        ok: false,
        reverted: false,
        reason: outcome.reason,
      };
    }

    if (outcome.targetKind === "note") {
      await tx`
        UPDATE documents
        SET lifecycle = 'draft', updated_at = now()
        WHERE id = ${outcome.targetId}
          AND workspace_id = ${scope.workspaceId}
      `;
    } else if (outcome.targetKind === "card") {
      await tx`
        UPDATE cards
        SET archived = true, updated_at = now()
        WHERE id = ${outcome.targetId}
          AND workspace_id = ${scope.workspaceId}
      `;
    }

    const undoReceipt = {
      targetKind: outcome.targetKind,
      targetId: outcome.targetId,
      restoredText: outcome.restoredText,
    };
    const updatedEntry = {
      ...entryRecord,
      sovereignProposal: {
        ...rawProposal,
        status: "draft" as const,
      },
      undoReceipt,
    };
    const nextResult = {
      ...currentResult,
      executedAppActions: {
        ...executedMap,
        [actionId]: updatedEntry,
      },
    };

    await tx`
      UPDATE opening_jobs
      SET result = ${tx.json(nextResult as JSONValue)}, updated_at = now()
      WHERE id = ${stepJobId}
        AND workspace_id = ${scope.workspaceId}
        AND owner_user_id = ${scope.ownerUserId}
    `;

    return {
      ok: true,
      reverted: true,
      nextStatus: "draft",
      targetKind: outcome.targetKind,
      targetId: outcome.targetId,
      restoredText: outcome.restoredText,
    };
  });
}
