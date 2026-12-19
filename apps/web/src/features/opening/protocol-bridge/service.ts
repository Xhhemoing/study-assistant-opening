import "server-only";
import { randomUUID } from "node:crypto";
import {
  discoverA2aAgent,
  probeAndListMcp,
  ProtocolBridgeNetworkError,
  readMcpMaterial,
  sendA2aMaterialTask,
  type ProtocolBridgeClientOptions,
} from "@aistudy/ai";
import {
  protocolBridgeActionInputSchema,
  protocolBridgeCreateInputSchema,
  protocolBridgeInboundTokenIdSchema,
  uuidSchema,
  type ProtocolBridgeConnectorView,
  type ProtocolBridgeInboundTokenView,
  type ProtocolBridgeScope,
  type Scope,
} from "@aistudy/contracts";
import {
  createCardRepository,
  createOpeningProtocolBridgeRepository,
  createOpeningStudyNoteRepository,
  CredentialVaultError,
  ProtocolBridgeRepoError,
  readOpeningSourceContent,
  type VerifiedProtocolBridgeToken,
} from "@aistudy/database";
import type { Sql } from "postgres";
import { z } from "zod";
import { ApiError } from "../../auth/service";
import type { Principal } from "../../../lib/authorization";
import { prepareCapture } from "../imports-text/markdown";
import { saveCaptureSource } from "../imports-text/capture-source";

function mapBridgeError(error: unknown): never {
  if (error instanceof ApiError) throw error;
  if (error instanceof CredentialVaultError) {
    throw new ApiError(
      "CONFIGURATION",
      "连接凭据加密未配置：请设置 OPENING_CONNECTION_KEY 或至少 32 位的 AUTH_SECRET。",
      503,
    );
  }
  if (error instanceof ProtocolBridgeRepoError) {
    if (error.code === "NOT_FOUND") throw new ApiError("NOT_FOUND", error.message, 404);
    if (error.code === "LIMIT_EXCEEDED") throw new ApiError("RATE_LIMITED", error.message, 429);
    if (error.code === "VAULT_CONFIG") throw new ApiError("CONFIGURATION", error.message, 503);
    throw new ApiError("CONFLICT", error.message, 409);
  }
  if (error instanceof ProtocolBridgeNetworkError) {
    if (error.code === "BLOCKED_ENDPOINT") throw new ApiError("VALIDATION", error.message, 400);
    if (error.code === "TIMEOUT") throw new ApiError("SERVICE_UNAVAILABLE", error.message, 504);
    throw new ApiError("SERVICE_UNAVAILABLE", error.message, 502);
  }
  if (error instanceof z.ZodError) {
    throw new ApiError("VALIDATION", error.issues[0]?.message ?? "请求参数无效。", 422);
  }
  throw error;
}

function principalFromScope(scope: Scope, sessionId = "protocol-bridge"): Principal {
  return { userId: scope.ownerUserId, workspaceId: scope.workspaceId, sessionId };
}

export async function listProtocolBridgeState(sql: Sql, scope: Scope): Promise<{
  connectors: ProtocolBridgeConnectorView[];
  inboundTokens: ProtocolBridgeInboundTokenView[];
}> {
  try {
    return await createOpeningProtocolBridgeRepository(sql).listViews(scope);
  } catch (error) {
    return mapBridgeError(error);
  }
}

export async function createProtocolBridgeItem(sql: Sql, scope: Scope, rawBody: unknown) {
  try {
    const input = protocolBridgeCreateInputSchema.parse(rawBody);
    const repo = createOpeningProtocolBridgeRepository(sql);
    if (input.kind === "connector") {
      const connector = await repo.createConnector(scope, {
        protocol: input.protocol,
        label: input.label,
        endpointUrl: input.endpointUrl,
        bearerToken: input.bearerToken,
        enabled: input.enabled,
      });
      return { kind: "connector" as const, connector };
    }
    const minted = await repo.mintInboundToken(scope, {
      label: input.label,
      scopes: input.scopes,
      allowedCourseIds: input.allowedCourseIds,
    });
    return { kind: "token" as const, token: minted.token, record: minted.record };
  } catch (error) {
    return mapBridgeError(error);
  }
}

export async function deleteProtocolBridgeItem(sql: Sql, scope: Scope, rawId: string) {
  try {
    const repo = createOpeningProtocolBridgeRepository(sql);
    if (uuidSchema.safeParse(rawId).success) {
      await repo.deleteConnector(scope, rawId);
      return { deleted: "connector" as const, id: rawId };
    }
    if (protocolBridgeInboundTokenIdSchema.safeParse(rawId).success) {
      const record = await repo.revokeInboundToken(scope, rawId);
      return { deleted: "token" as const, id: rawId, record };
    }
    throw new ApiError("VALIDATION", "无效的连接器或令牌标识。", 400);
  } catch (error) {
    return mapBridgeError(error);
  }
}

export async function ingestBridgeMarkdownMaterial(
  sql: Sql,
  principal: Principal,
  input: { title?: string; content: string; courseId?: string | null },
) {
  const capture = prepareCapture({ content: input.content, title: input.title });
  if (!capture.content) {
    throw new ApiError("VALIDATION", "导入的学习资料内容不能为空。", 400);
  }
  const saved = await saveCaptureSource(
    sql,
    principal,
    capture,
    undefined,
    false,
    input.courseId ?? null,
  );
  const stateRows = await sql`SELECT parse_state FROM opening_sources WHERE id=${saved.sourceId} AND workspace_id=${principal.workspaceId}`;
  const parseState = typeof stateRows[0]?.parse_state === "string" ? stateRows[0].parse_state : "ready";
  return {
    sourceId: saved.sourceId,
    name: saved.name,
    bytes: saved.bytes,
    parseState,
  };
}

export async function runConnectorAction(
  sql: Sql,
  principal: Principal,
  connectorId: string,
  rawBody: unknown,
  clientOpts?: ProtocolBridgeClientOptions,
) {
  const scope: Scope = { workspaceId: principal.workspaceId, ownerUserId: principal.userId };
  const repo = createOpeningProtocolBridgeRepository(sql);
  try {
    const parsedId = uuidSchema.parse(connectorId);
    const action = protocolBridgeActionInputSchema.parse(rawBody);
    const { connector, bearerToken } = await repo.getConnectorWithSecret(scope, parsedId);

    if (action.action === "probe" || action.action === "list-resources") {
      try {
        if (connector.protocol === "mcp") {
          const result = await probeAndListMcp(connector.endpointUrl, bearerToken, clientOpts);
          const updated = await repo.recordConnectorCheck(scope, connector.id, {
            cachedCapabilities: {
              resourcesCount: result.resources.length,
              tools: result.tools.map((t) => t.name).slice(0, 64),
              ...(result.serverName ? { agentName: result.serverName.slice(0, 120) } : {}),
            },
            lastError: null,
          });
          return {
            connector: updated,
            protocol: "mcp" as const,
            resources: result.resources,
            tools: result.tools,
          };
        }
        const card = await discoverA2aAgent(connector.endpointUrl, bearerToken, clientOpts);
        const updated = await repo.recordConnectorCheck(scope, connector.id, {
          cachedCapabilities: {
            agentName: card.name,
            skills: card.skills,
          },
          lastError: null,
        });
        return {
          connector: updated,
          protocol: "a2a" as const,
          agentCard: card,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "探测失败";
        await repo.recordConnectorCheck(scope, connector.id, { lastError: message }).catch(() => undefined);
        throw err;
      }
    }

    if (action.action === "import") {
      if (connector.protocol !== "mcp") {
        throw new ApiError("VALIDATION", "仅 MCP 连接器支持资源或工具导入，A2A 请使用委派。", 400);
      }
      const material =
        action.mode === "resource"
          ? await readMcpMaterial(
              connector.endpointUrl,
              { mode: "resource", uri: action.uri ?? "", title: action.title },
              bearerToken,
              clientOpts,
            )
          : await readMcpMaterial(
              connector.endpointUrl,
              { mode: "tool", toolName: action.toolName ?? "", args: action.args, title: action.title },
              bearerToken,
              clientOpts,
            );
      return await ingestBridgeMarkdownMaterial(sql, principal, {
        title: material.title,
        content: material.markdown,
        courseId: action.courseId ?? null,
      });
    }

    if (connector.protocol !== "a2a") {
      throw new ApiError("VALIDATION", "仅 A2A 连接器支持任务委派。", 400);
    }
    const card = await discoverA2aAgent(connector.endpointUrl, bearerToken, clientOpts);
    const artifact = await sendA2aMaterialTask(
      card.serviceUrl,
      { prompt: action.prompt, courseContext: action.courseContext, title: action.title },
      bearerToken,
      clientOpts,
    );
    return await ingestBridgeMarkdownMaterial(sql, principal, {
      title: artifact.title,
      content: artifact.markdown,
      courseId: action.courseId ?? null,
    });
  } catch (error) {
    return mapBridgeError(error);
  }
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export async function authenticateProtocolBridgeRequest(
  sql: Sql,
  request: Request,
): Promise<{ auth: VerifiedProtocolBridgeToken; principal: Principal }> {
  const rawToken = extractBearerToken(request);
  if (!rawToken) {
    throw new ApiError("UNAUTHENTICATED", "缺少有效的 Bearer 访问令牌。", 401);
  }
  const auth = await createOpeningProtocolBridgeRepository(sql).verifyInboundToken(rawToken);
  if (!auth) {
    throw new ApiError("UNAUTHENTICATED", "访问令牌无效或已撤销。", 401);
  }
  return {
    auth,
    principal: principalFromScope(auth.scope, `pat:${auth.tokenId}`),
  };
}

function hasAnyScope(auth: VerifiedProtocolBridgeToken, required: ProtocolBridgeScope[]): boolean {
  return required.some((s) => auth.scopes.includes(s));
}

function assertScope(auth: VerifiedProtocolBridgeToken, required: ProtocolBridgeScope[]) {
  if (!hasAnyScope(auth, required)) {
    throw new ApiError("WORKSPACE_FORBIDDEN", `当前访问令牌缺少权限：${required.join(" 或 ")}`, 403);
  }
}

function assertCourseAllowed(auth: VerifiedProtocolBridgeToken, courseId?: string | null) {
  if (!auth.allowedCourseIds?.length) return;
  if (!courseId || !auth.allowedCourseIds.includes(courseId)) {
    throw new ApiError("WORKSPACE_FORBIDDEN", "当前访问令牌未授权访问该课程。", 403);
  }
}

async function listScopedCourses(sql: Sql, auth: VerifiedProtocolBridgeToken) {
  const rows = auth.allowedCourseIds?.length
    ? await sql`SELECT id, title, slug FROM courses
        WHERE workspace_id=${auth.scope.workspaceId} AND archived_at IS NULL
          AND id = ANY(${auth.allowedCourseIds}::uuid[])
        ORDER BY updated_at DESC LIMIT 50`
    : await sql`SELECT id, title, slug FROM courses
        WHERE workspace_id=${auth.scope.workspaceId} AND archived_at IS NULL
        ORDER BY updated_at DESC LIMIT 50`;
  return rows.map((r) => ({ id: String(r.id), title: String(r.title), slug: String(r.slug) }));
}

async function listScopedMaterials(sql: Sql, auth: VerifiedProtocolBridgeToken, courseId?: string) {
  if (courseId) assertCourseAllowed(auth, courseId);
  const effectiveCourseFilter = courseId
    ? [courseId]
    : auth.allowedCourseIds?.length
      ? auth.allowedCourseIds
      : null;

  const rows = effectiveCourseFilter
    ? await sql`SELECT DISTINCT s.id, s.name, s.mime, s.bytes, s.parse_state, s.created_at
        FROM opening_sources s
        JOIN course_asset_memberships m
          ON m.workspace_id = s.workspace_id AND m.asset_type = 'source' AND m.asset_id = s.id
        WHERE s.workspace_id = ${auth.scope.workspaceId}
          AND s.upload_state = 'uploaded'
          AND m.course_id = ANY(${effectiveCourseFilter}::uuid[])
          AND (m.purpose IS NULL OR m.purpose <> 'mock_exam')
          AND NOT EXISTS (
            SELECT 1 FROM opening_privacy_exclusions e
            WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM course_asset_memberships mx
            WHERE mx.workspace_id = s.workspace_id AND mx.asset_type = 'source'
              AND mx.asset_id = s.id AND mx.purpose = 'mock_exam'
          )
        ORDER BY s.created_at DESC LIMIT 50`
    : await sql`SELECT s.id, s.name, s.mime, s.bytes, s.parse_state, s.created_at
        FROM opening_sources s
        WHERE s.workspace_id = ${auth.scope.workspaceId}
          AND s.upload_state = 'uploaded'
          AND NOT EXISTS (
            SELECT 1 FROM opening_privacy_exclusions e
            WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM course_asset_memberships mx
            WHERE mx.workspace_id = s.workspace_id AND mx.asset_type = 'source'
              AND mx.asset_id = s.id AND mx.purpose = 'mock_exam'
          )
        ORDER BY s.created_at DESC LIMIT 50`;

  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    mime: String(r.mime),
    bytes: Number(r.bytes),
    parseState: String(r.parse_state),
    createdAt: new Date(r.created_at as string | Date).toISOString(),
  }));
}

const MCP_MATERIAL_MAX_TOTAL_CHARS = 120_000;

async function readScopedMaterial(
  sql: Sql,
  auth: VerifiedProtocolBridgeToken,
  sourceId: string,
  requestedPage?: number,
) {
  const id = uuidSchema.parse(sourceId);
  const guardRows = await sql`SELECT s.id, s.name
    FROM opening_sources s
    WHERE s.id = ${id} AND s.workspace_id = ${auth.scope.workspaceId}
      AND s.upload_state = 'uploaded'
      AND NOT EXISTS (
        SELECT 1 FROM opening_privacy_exclusions e
        WHERE e.workspace_id = s.workspace_id AND e.source_id = s.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM course_asset_memberships mx
        WHERE mx.workspace_id = s.workspace_id AND mx.asset_type = 'source'
          AND mx.asset_id = s.id AND mx.purpose = 'mock_exam'
      )`;
  if (!guardRows.length) {
    throw new ApiError("NOT_FOUND", "资料不存在或已被隐私保护排除。", 404);
  }
  if (auth.allowedCourseIds?.length) {
    const courseRows = await sql`SELECT 1 FROM course_asset_memberships
      WHERE workspace_id=${auth.scope.workspaceId} AND asset_type='source'
        AND asset_id=${id} AND course_id = ANY(${auth.allowedCourseIds}::uuid[])
      LIMIT 1`;
    if (!courseRows.length) {
      throw new ApiError("WORKSPACE_FORBIDDEN", "当前令牌无权读取该课程外的资料。", 403);
    }
  }
  const readPageSafe = async (input: { version?: number; page?: number | null }) => {
    try {
      return await readOpeningSourceContent(sql, auth.scope, id, input);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && "code" in err && (err.code === "NOT_FOUND" || err.code === "CONFLICT")) {
        throw new ApiError(err.code, err.message, err.code === "NOT_FOUND" ? 404 : 409);
      }
      throw err;
    }
  };
  if (requestedPage !== undefined) {
    const single = await readPageSafe({ page: requestedPage });
    if (single.truncated) {
      throw new ApiError(
        "CONFLICT",
        `第 ${requestedPage} 页正文超过单页 20000 字上限，已拒绝将截断内容作为完整材料返回。`,
        409,
      );
    }
    return { id, name: String(guardRows[0]!.name), ...single };
  }
  const first = await readPageSafe({});
  const validPages = first.pages.filter((p): p is number => p !== null);
  const pageHint = validPages.length > 0
    ? `请按页分页读取（例如 aistudy://materials/${id}?page=${validPages[0]}，可选页码：${validPages.slice(0, 10).join(", ")}${validPages.length > 10 ? "…" : ""}）。`
    : "请缩小资料篇幅后再读取。";
  if (first.truncated || first.text.length > MCP_MATERIAL_MAX_TOTAL_CHARS) {
    throw new ApiError("CONFLICT", `材料单页或总正文超过单次完整读取上限；${pageHint}`, 409);
  }
  const pinnedVersion = first.version;
  const pageTexts: string[] = [first.text];
  let totalChars = first.text.length;
  for (const nextPage of first.pages.slice(1)) {
    const next = await readPageSafe({ version: pinnedVersion, page: nextPage });
    if (next.truncated || totalChars + 2 + next.text.length > MCP_MATERIAL_MAX_TOTAL_CHARS) {
      throw new ApiError(
        "CONFLICT",
        `材料共 ${first.pages.length} 页（约 ${first.characters} 字），超过单次 ${MCP_MATERIAL_MAX_TOTAL_CHARS} 字完整读取上限；${pageHint}`,
        409,
      );
    }
    if (next.text) {
      pageTexts.push(next.text);
      totalChars += 2 + next.text.length;
    }
  }
  return {
    id,
    name: String(guardRows[0]!.name),
    ...first,
    text: pageTexts.filter(Boolean).join("\n\n"),
    truncated: false,
  };
}

async function getScopedLearningStatus(sql: Sql, auth: VerifiedProtocolBridgeToken, courseId?: string) {
  if (courseId) assertCourseAllowed(auth, courseId);
  const courses = await listScopedCourses(sql, auth);
  const targetCourseIds = courseId ? [courseId] : auth.allowedCourseIds?.length ? auth.allowedCourseIds : null;

  const dueRows = targetCourseIds
    ? await sql`SELECT count(*)::int AS n
        FROM card_review_states rs
        JOIN cards c ON c.id = rs.card_id AND c.workspace_id = rs.workspace_id
        WHERE rs.workspace_id = ${auth.scope.workspaceId}
          AND rs.owner_user_id = ${auth.scope.ownerUserId}
          AND rs.due_at <= now()
          AND c.archived = false
          AND c.auto_paused = false
          AND c.course_id = ANY(${targetCourseIds}::uuid[])`
    : await sql`SELECT count(*)::int AS n
        FROM card_review_states rs
        JOIN cards c ON c.id = rs.card_id AND c.workspace_id = rs.workspace_id
        WHERE rs.workspace_id = ${auth.scope.workspaceId}
          AND rs.owner_user_id = ${auth.scope.ownerUserId}
          AND rs.due_at <= now()
          AND c.archived = false
          AND c.auto_paused = false`;

  const taskRows = targetCourseIds
    ? await sql`SELECT count(*)::int AS n
        FROM opening_tasks
        WHERE workspace_id = ${auth.scope.workspaceId}
          AND owner_user_id = ${auth.scope.ownerUserId}
          AND status = 'pending'
          AND course_id = ANY(${targetCourseIds}::uuid[])`
    : await sql`SELECT count(*)::int AS n
        FROM opening_tasks
        WHERE workspace_id = ${auth.scope.workspaceId}
          AND owner_user_id = ${auth.scope.ownerUserId}
          AND status = 'pending'`;

  return {
    activeCourses: courses,
    dueReviewCardCount: Number(dueRows[0]?.n ?? 0),
    pendingTaskCount: Number(taskRows[0]?.n ?? 0),
  };
}

export async function executeBridgeTool(
  sql: Sql,
  auth: VerifiedProtocolBridgeToken,
  principal: Principal,
  toolName: string,
  rawArgs: unknown,
) {
  const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
  switch (toolName) {
    case "list_courses": {
      assertScope(auth, ["materials:read", "status:read"]);
      return { courses: await listScopedCourses(sql, auth) };
    }
    case "list_materials": {
      assertScope(auth, ["materials:read"]);
      const parsed = z.object({ courseId: uuidSchema.optional() }).parse(args);
      return { materials: await listScopedMaterials(sql, auth, parsed.courseId) };
    }
    case "read_material": {
      assertScope(auth, ["materials:read"]);
      const parsed = z
        .object({
          sourceId: uuidSchema,
          page: z.number().int().min(1).optional(),
        })
        .parse(args);
      return await readScopedMaterial(sql, auth, parsed.sourceId, parsed.page);
    }
    case "import_study_material": {
      assertScope(auth, ["materials:write"]);
      const parsed = z
        .object({
          title: z.string().trim().min(1).max(120).optional(),
          content: z.string().min(1).max(200_000),
          courseId: uuidSchema.nullable().optional(),
        })
        .parse(args);
      if (auth.allowedCourseIds?.length) assertCourseAllowed(auth, parsed.courseId);
      return await ingestBridgeMarkdownMaterial(sql, principal, parsed);
    }
    case "create_study_note": {
      assertScope(auth, ["notes:write"]);
      const parsed = z
        .object({
          title: z.string().trim().min(1).max(200),
          content: z.string().trim().min(1).max(20_000),
          courseId: uuidSchema.nullable().optional(),
        })
        .parse(args);
      if (auth.allowedCourseIds?.length) assertCourseAllowed(auth, parsed.courseId);
      const created = await createOpeningStudyNoteRepository(sql).create(auth.scope, {
        clientKey: `pb-note-${randomUUID()}`,
        title: parsed.title,
        text: parsed.content,
        courseId: parsed.courseId ?? null,
        goalId: null,
        requirementId: null,
        purpose: "reference",
        origin: null,
      });
      return { documentId: created.documentId, title: parsed.title };
    }
    case "create_review_cards": {
      assertScope(auth, ["cards:write"]);
      const parsed = z
        .object({
          courseId: uuidSchema.nullable().optional(),
          cards: z
            .array(z.object({ front: z.string().trim().min(1).max(2000), back: z.string().trim().min(1).max(4000) }))
            .min(1)
            .max(20),
        })
        .parse(args);
      if (auth.allowedCourseIds?.length) assertCourseAllowed(auth, parsed.courseId);
      const repo = createCardRepository(sql);
      const createdIds: string[] = [];
      for (const card of parsed.cards) {
        const record = await repo.createCard({
          workspaceId: auth.scope.workspaceId,
          ownerUserId: auth.scope.ownerUserId,
          front: card.front,
          back: card.back,
          courseId: parsed.courseId ?? null,
          tags: ["protocol-bridge"],
        });
        createdIds.push(record.id);
      }
      return { createdCount: createdIds.length, cardIds: createdIds };
    }
    case "get_learning_status": {
      assertScope(auth, ["status:read"]);
      const parsed = z.object({ courseId: uuidSchema.optional() }).parse(args);
      return await getScopedLearningStatus(sql, auth, parsed.courseId);
    }
    default:
      throw new ApiError("NOT_FOUND", `未知工具：${toolName}`, 404);
  }
}

export const INBOUND_MCP_TOOLS = [
  {
    name: "list_courses",
    description: "List active courses accessible to this token.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_materials",
    description: "List study materials excluding privacy-excluded and mock-exam items.",
    inputSchema: {
      type: "object",
      properties: { courseId: { type: "string", format: "uuid" } },
      additionalProperties: false,
    },
  },
  {
    name: "read_material",
    description: "Read full multi-page study material text (or a specific page when paginated).",
    inputSchema: {
      type: "object",
      required: ["sourceId"],
      properties: {
        sourceId: { type: "string", format: "uuid" },
        page: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "import_study_material",
    description: "Import Markdown study material directly into the learner's workspace sources.",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        courseId: { type: ["string", "null"], format: "uuid" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_study_note",
    description: "Create a reference study note in the learner's library.",
    inputSchema: {
      type: "object",
      required: ["title", "content"],
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        courseId: { type: ["string", "null"], format: "uuid" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_review_cards",
    description: "Create 1-20 FSRS spaced-repetition review cards.",
    inputSchema: {
      type: "object",
      required: ["cards"],
      properties: {
        courseId: { type: ["string", "null"], format: "uuid" },
        cards: {
          type: "array",
          items: {
            type: "object",
            required: ["front", "back"],
            properties: { front: { type: "string" }, back: { type: "string" } },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_learning_status",
    description: "Get active courses, due review card count, and pending task count.",
    inputSchema: {
      type: "object",
      properties: { courseId: { type: "string", format: "uuid" } },
      additionalProperties: false,
    },
  },
] as const;

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

export async function handleInboundMcpRpc(
  sql: Sql,
  auth: VerifiedProtocolBridgeToken,
  principal: Principal,
  rawBody: unknown,
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const req = (rawBody && typeof rawBody === "object" ? rawBody : {}) as JsonRpcRequest;
  const id = req.id ?? null;
  const method = typeof req.method === "string" ? req.method : "";
  const ok = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id, result } });
  const rpcErr = (code: number, message: string, httpStatus = 200) => ({
    status: httpStatus,
    body: { jsonrpc: "2.0", id, error: { code, message } },
  });

  if (method === "notifications/initialized") {
    return { status: 202, body: null };
  }

  try {
    switch (method) {
      case "initialize":
        return ok({
          protocolVersion: "2025-06-18",
          capabilities: { resources: {}, tools: {} },
          serverInfo: { name: "aistudy-protocol-bridge", version: "1.0.0" },
        });
      case "ping":
        return ok({});
      case "resources/list": {
        assertScope(auth, ["materials:read"]);
        const materials = await listScopedMaterials(sql, auth);
        return ok({
          resources: [
            { uri: "aistudy://courses", name: "Active Courses", mimeType: "application/json" },
            ...materials.map((m) => ({
              uri: `aistudy://materials/${m.id}`,
              name: m.name,
              mimeType: m.mime,
            })),
          ],
        });
      }
      case "resources/read": {
        assertScope(auth, ["materials:read"]);
        const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
        if (uri === "aistudy://courses") {
          const courses = await listScopedCourses(sql, auth);
          return ok({
            contents: [{ uri, mimeType: "application/json", text: JSON.stringify({ courses }, null, 2) }],
          });
        }
        const match = /^aistudy:\/\/materials\/([0-9a-f-]{36})(?:\?page=(\d+))?$/i.exec(uri);
        if (!match) return rpcErr(-32602, "Unsupported resource URI");
        const requestedPage = match[2] !== undefined ? Number.parseInt(match[2], 10) : undefined;
        if (requestedPage !== undefined && (!Number.isSafeInteger(requestedPage) || requestedPage < 1)) {
          return rpcErr(-32602, "Invalid page query parameter");
        }
        const content = await readScopedMaterial(sql, auth, match[1]!, requestedPage);
        return ok({
          contents: [{ uri, mimeType: "text/markdown", text: content.text }],
        });
      }
      case "tools/list":
        return ok({ tools: INBOUND_MCP_TOOLS });
      case "tools/call": {
        const name = typeof req.params?.name === "string" ? req.params.name : "";
        const result = await executeBridgeTool(sql, auth, principal, name, req.params?.arguments);
        return ok({
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        });
      }
      default:
        return rpcErr(-32601, `Method not found: ${method}`);
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return rpcErr(err.status >= 400 && err.status < 500 ? -32001 : -32603, err.message);
    }
    return rpcErr(-32603, "Internal server error");
  }
}

export function buildA2aAgentCard(origin: string) {
  return {
    name: "AIstudy Learning Workspace",
    description: "Import study materials, create notes/cards, and inspect learning status via Bearer Personal Access Token.",
    url: `${origin}/api/opening/a2a`,
    version: "1.0.0",
    capabilities: { streaming: false, pushNotifications: false },
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer", bearerFormat: "asp_pat_..." },
    },
    security: [{ bearer: [] }],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["application/json", "text/plain"],
    skills: [
      { id: "import_study_material", name: "Import Study Material", description: "Import Markdown learning material into workspace sources." },
      { id: "create_study_note", name: "Create Study Note", description: "Save a reference study note in the learner's library." },
      { id: "create_review_cards", name: "Create Review Cards", description: "Create FSRS spaced-repetition review cards." },
      { id: "get_learning_status", name: "Get Learning Status", description: "Read active courses, due card count, and pending task count." },
    ],
  };
}

export async function handleInboundA2aRpc(
  sql: Sql,
  auth: VerifiedProtocolBridgeToken,
  principal: Principal,
  rawBody: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const req = (rawBody && typeof rawBody === "object" ? rawBody : {}) as JsonRpcRequest;
  const id = req.id ?? null;
  const method = typeof req.method === "string" ? req.method : "";
  const rpcErr = (code: number, message: string) => ({
    status: 200,
    body: { jsonrpc: "2.0", id, error: { code, message } },
  });

  if (method !== "message/send" && method !== "tasks/send") {
    return rpcErr(-32601, `Method not found: ${method}`);
  }

  try {
    const message = (req.params?.message && typeof req.params.message === "object"
      ? req.params.message
      : {}) as { parts?: unknown[] };
    const parts = Array.isArray(message.parts) ? message.parts : [];
    const dataPart = parts.find(
      (p): p is { data: Record<string, unknown> } =>
        Boolean(p && typeof p === "object" && "data" in p && p.data && typeof p.data === "object"),
    );

    let output: unknown;
    let artifactName = "result";
    if (dataPart && typeof dataPart.data.action === "string") {
      artifactName = dataPart.data.action;
      output = await executeBridgeTool(sql, auth, principal, dataPart.data.action, dataPart.data);
    } else {
      const texts = parts
        .filter((p): p is { text: string } => Boolean(p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string"))
        .map((p) => p.text)
        .join("\n\n")
        .trim();
      if (!texts) {
        return rpcErr(-32602, "A2A message must include a structured data part with action or non-empty Markdown text.");
      }
      artifactName = "imported_material";
      output = await executeBridgeTool(sql, auth, principal, "import_study_material", { content: texts });
    }

    const taskId = randomUUID();
    const contextId = randomUUID();
    return {
      status: 200,
      body: {
        jsonrpc: "2.0",
        id,
        result: {
          id: taskId,
          contextId,
          status: { state: "completed", timestamp: new Date().toISOString() },
          artifacts: [
            {
              artifactId: randomUUID(),
              name: artifactName,
              parts: [{ kind: "data", data: output }],
            },
          ],
        },
      },
    };
  } catch (err) {
    if (err instanceof ApiError) {
      return rpcErr(-32001, err.message);
    }
    return rpcErr(-32603, "Internal server error");
  }
}
