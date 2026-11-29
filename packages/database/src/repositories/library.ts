import { openingNoteReadable } from "./opening-note-provenance";
import {
  collectProtectedBlockIds,
  excludeAnswerKeys,
  hasForgedOrProtectedBlock,
  mergePreservedProtectedBlocks,
  PROTECTED_ANSWER_BLOCK_ERROR_MESSAGE,
  readDocumentAnswerKeyIds,
} from "./library-protected-blocks";
import { randomUUID } from "node:crypto";
import {
  assetLifecycleSchema,
  assertLifecycleTransition,
  LifecycleTransitionError,
  type AssetLifecycle,
} from "@aistudy/contracts";
import type { Sql, TransactionSql } from "postgres";
import type { RevisionBlockSnapshot } from "../schema/library";
import { wrapLikePattern } from "../search-pattern";
import { lockOpeningJobExecution, type OpeningJobScope } from "./opening-job-execution";
import { lockWorkspaceLearningHistory } from "./opening-learning-facts";

function normalizeSearchText(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}

const LIFECYCLES = new Set(assetLifecycleSchema.options);
const RELATION_TYPES = new Set([
  "references",
  "supports",
  "embeds",
  "derived_from",
  "related",
] as const);
const SUBJECT_TYPES = new Set(["document", "block"] as const);
const VALUE_TYPES = new Set(["string", "number", "boolean", "json"] as const);

export type LibraryErrorCode =
  | "NOT_FOUND"
  | "VALIDATION"
  | "WORKSPACE_MISMATCH"
  | "CROSS_WORKSPACE_REFERENCE"
  | "INVALID_LIFECYCLE_TRANSITION"
  | "CONFLICT";

export class LibraryError extends Error {
  readonly code: LibraryErrorCode;

  constructor(code: LibraryErrorCode, message: string) {
    super(message);
    this.name = "LibraryError";
    this.code = code;
  }
}

export type BlockInput = {
  id: string;
  type: string;
  content: Record<string, unknown>;
};

export type DocumentRecord = {
  id: string;
  workspaceId: string;
  title: string;
  lifecycle: AssetLifecycle;
  schemaVersion: number;
  currentRevisionNumber: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  blocks: Array<{
    id: string;
    type: string;
    position: number;
    content: Record<string, unknown>;
  }>;
};

export type RevisionRecord = {
  id: string;
  workspaceId: string;
  documentId: string;
  revisionNumber: number;
  parentRevisionNumber: number | null;
  title: string;
  lifecycle: AssetLifecycle;
  reason: string;
  blocks: RevisionBlockSnapshot[];
  createdAt: Date;
};

export type RelationRecord = {
  id: string;
  workspaceId: string;
  fromType: "document" | "block";
  fromId: string;
  toType: "document" | "block";
  toId: string;
  relationType: string;
  source: "manual" | "wiki-link";
  createdAt: Date;
};

export type PropertyRecord = {
  id: string;
  workspaceId: string;
  subjectType: "document" | "block";
  subjectId: string;
  key: string;
  valueType: "string" | "number" | "boolean" | "json";
  value: unknown;
  createdAt: Date;
  updatedAt: Date;
};

export type SearchLibraryRow = {
  id: string;
  type: "document" | "course";
  title: string;
  body: string;
  tags: string[];
  lifecycle?: AssetLifecycle;
  courseMemberships?: Array<{ id: string; title: string }>;
};

export type LibraryRepository = {
  createWorkspace(input: {
    id: string;
    ownerUserId: string;
  }): Promise<void>;

  createDocument(input: {
    workspaceId: string;
    jobScope?: OpeningJobScope;
    title: string;
    lifecycle?: AssetLifecycle;
    blocks: BlockInput[];
    documentId?: string;
  }): Promise<DocumentRecord>;

  getDocument(input: {
    workspaceId: string;
    documentId: string;
    includeDeleted?: boolean;
    /** Legacy redaction switch. `false` never disables the learner default. */
    redactAnswerKeys?: boolean;
    /** Server-only opt-in for trusted composition and inspection callers. */
    includeAnswerKeys?: boolean;
  }): Promise<DocumentRecord>;

  getBlock(input: {
    workspaceId: string;
    blockId: string;
    includeDeleted?: boolean;
    /** Server-only opt-in for trusted composition and inspection callers. */
    includeAnswerKeys?: boolean;
    /** Legacy redaction switch. `false` never disables the learner default. */
    redactAnswerKeys?: boolean;
  }): Promise<{
    id: string;
    documentId: string;
    type: string;
    position: number;
    content: Record<string, unknown>;
    document: DocumentRecord;
  }>;

  listDocuments(input: {
    workspaceId: string;
    /** Legacy redaction switch. `false` never disables the learner default. */
    redactAnswerKeys?: boolean;
    /** Server-only opt-in for trusted composition and inspection callers. */
    includeAnswerKeys?: boolean;
  }): Promise<DocumentRecord[]>;

  updateDocument(input: {
    workspaceId: string;
    jobScope?: OpeningJobScope;
    documentId: string;
    expectedRevisionNumber: number;
    title?: string;
    lifecycle?: AssetLifecycle;
    blocks: BlockInput[];
    reason?: string;
    /** Legacy redaction switch. `false` never disables the learner default. */
    redactAnswerKeys?: boolean;
    /** Server-only opt-in for trusted composition callers that author full blocks including answer keys. */
    includeAnswerKeys?: boolean;
  }): Promise<DocumentRecord>;

  /** Server-only composition: caller owns the transaction and commit. */
  updateDocumentInTx(tx: TransactionSql, input: Parameters<LibraryRepository["updateDocument"]>[0], revisionId?: string): Promise<DocumentRecord>;

  softDeleteDocument(input: {
    workspaceId: string;
    documentId: string;
  }): Promise<void>;

  restoreDocument(input: {
    workspaceId: string;
    documentId: string;
  }): Promise<DocumentRecord>;

  listRevisions(input: {
    workspaceId: string;
    documentId: string;
  }): Promise<RevisionRecord[]>;

  getRevision(input: {
    workspaceId: string;
    documentId: string;
    revisionNumber: number;
  }): Promise<RevisionRecord>;

  createRelation(input: {
    workspaceId: string;
    fromType: "document" | "block";
    fromId: string;
    toType: "document" | "block";
    toId: string;
    relationType: string;
    source?: "manual" | "wiki-link";
  }): Promise<RelationRecord>;

  listRelations(input: {
    workspaceId: string;
    subjectType: "document" | "block";
    subjectId: string;
  }): Promise<RelationRecord[]>;

  getRelation(input: {
    workspaceId: string;
    relationId: string;
  }): Promise<RelationRecord>;

  updateRelationType(input: {
    workspaceId: string;
    relationId: string;
    relationType: string;
  }): Promise<RelationRecord>;

  deleteRelation(input: {
    workspaceId: string;
    relationId: string;
  }): Promise<void>;

  syncWikiLinkRelations(input: {
    workspaceId: string;
    documentId: string;
    targetDocumentIds: string[];
  }): Promise<{ indexed: number }>;

  setProperty(input: {
    workspaceId: string;
    subjectType: "document" | "block";
    subjectId: string;
    key: string;
    valueType: "string" | "number" | "boolean" | "json";
    value: unknown;
  }): Promise<PropertyRecord>;

  listProperties(input: {
    workspaceId: string;
    subjectType: "document" | "block";
    subjectId: string;
  }): Promise<PropertyRecord[]>;

  searchLibrary(input: {
    workspaceId: string;
    query: string;
    limit?: number;
    /** Server-only opt-in for trusted composition and inspection callers. */
    includeAnswerKeys?: boolean;
    /** Legacy redaction switch. `false` never disables the learner default. */
    redactAnswerKeys?: boolean;
  }): Promise<SearchLibraryRow[]>;
};

type SqlClient = Sql;

function assertUuid(value: string, field: string): void {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new LibraryError("VALIDATION", `Invalid UUID for ${field}`);
  }
}

function assertLifecycle(value: string): asserts value is AssetLifecycle {
  if (!LIFECYCLES.has(value as AssetLifecycle)) {
    throw new LibraryError("VALIDATION", `Invalid lifecycle: ${value}`);
  }
}

function extractSearchableText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(extractSearchableText).join(" ").trim();
  }
  if (value && typeof value === "object") {
    return Object.entries(value)
      .filter(([key]) => key !== "id" && key !== "type" && key !== "props")
      .map(([, child]) => extractSearchableText(child))
      .join(" ")
      .trim();
  }
  return "";
}

function normalizeBlocks(blocks: BlockInput[]): RevisionBlockSnapshot[] {
  if (!blocks.length) {
    throw new LibraryError("VALIDATION", "Document requires at least one block");
  }

  const seen = new Set<string>();
  return blocks.map((block, position) => {
    assertUuid(block.id, "block.id");
    const idKey = block.id.toLowerCase();
    if (seen.has(idKey)) {
      throw new LibraryError("VALIDATION", `Duplicate block id: ${block.id}`);
    }
    seen.add(idKey);
    if (!block.type || !block.type.trim()) {
      throw new LibraryError("VALIDATION", "Block type is required");
    }
    if (
      block.content === null ||
      typeof block.content !== "object" ||
      Array.isArray(block.content)
    ) {
      throw new LibraryError("VALIDATION", "Block content must be an object");
    }
    return {
      id: block.id,
      type: block.type,
      position,
      content: block.content,
    };
  });
}

function mapDocRow(
  row: {
    id: string;
    workspace_id: string;
    title: string;
    lifecycle: string;
    schema_version: number;
    current_revision_number: number;
    created_at: Date | string;
    updated_at: Date | string;
    deleted_at: Date | string | null;
  },
  blocks: RevisionBlockSnapshot[],
): DocumentRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    lifecycle: row.lifecycle as AssetLifecycle,
    schemaVersion: row.schema_version,
    currentRevisionNumber: row.current_revision_number,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
    blocks: blocks.map((b) => ({
      id: b.id,
      type: b.type,
      position: b.position,
      content: b.content,
    })),
  };
}

function mapRevisionRow(row: {
  id: string;
  workspace_id: string;
  document_id: string;
  revision_number: number;
  parent_revision_number: number | null;
  title: string;
  lifecycle: string;
  reason: string;
  blocks: RevisionBlockSnapshot[];
  created_at: Date | string;
}): RevisionRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    documentId: row.document_id,
    revisionNumber: row.revision_number,
    parentRevisionNumber: row.parent_revision_number,
    title: row.title,
    lifecycle: row.lifecycle as AssetLifecycle,
    reason: row.reason,
    blocks: row.blocks,
    createdAt: new Date(row.created_at),
  };
}

type AnswerKeyReadOptions = { includeAnswerKeys?: boolean; redactAnswerKeys?: boolean };

function shouldRedactAnswerKeys(input: AnswerKeyReadOptions): boolean {
  return input.redactAnswerKeys === true || input.includeAnswerKeys !== true;
}

function visibleSearchBlockCondition(client: SqlClient, input: AnswerKeyReadOptions) {
  if (!shouldRedactAnswerKeys(input)) return client`TRUE`;
  return client`NOT (
    b.type IN ('answer_key', 'solution')
    OR COALESCE(b.content->>'role' IN ('answer_key', 'solution'), FALSE)
    OR COALESCE(b.content->>'blockType' IN ('answer_key', 'solution'), FALSE)
    OR EXISTS (
      SELECT 1
      FROM opening_teaching_activity_specs answer_spec
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(answer_spec.block_order) = 'array'
          THEN answer_spec.block_order ELSE '[]'::jsonb END
      ) answer_ref
      WHERE answer_spec.workspace_id = d.workspace_id
        AND answer_spec.document_id = d.id
        AND (
          answer_ref->>'role' = 'answer_key'
          OR answer_ref->>'blockType' IN ('answer_key', 'solution')
        )
        AND lower(answer_ref->>'blockId') = lower(b.id::text)
    )
    OR EXISTS (
      SELECT 1
      FROM opening_note_provenance answer_note
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(answer_note.context_source_refs) = 'array'
          THEN answer_note.context_source_refs ELSE '[]'::jsonb END
      ) provenance_ref
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(provenance_ref->'answerKeyBlockIds') = 'array'
          THEN provenance_ref->'answerKeyBlockIds' ELSE '[]'::jsonb END
      ) answer_id
      WHERE answer_note.workspace_id = d.workspace_id
        AND answer_note.document_id = d.id
        AND lower(answer_id) = lower(b.id::text)
    )
  )`;
}

function assertClientBlocksDoNotForgeProtected(
  rawBlocks: readonly BlockInput[],
  protectedIds: ReadonlySet<string>,
): void {
  if (hasForgedOrProtectedBlock(rawBlocks, protectedIds)) {
    throw new LibraryError("VALIDATION", PROTECTED_ANSWER_BLOCK_ERROR_MESSAGE);
  }
}

export function createLibraryRepository(sql: SqlClient): LibraryRepository {
  function readAnswerKeys(workspaceId: string, documentIds: string[], client: SqlClient = sql) {
    return readDocumentAnswerKeyIds(client, workspaceId, documentIds);
  }

  async function ensureWorkspace(workspaceId: string, client: SqlClient = sql): Promise<void> {
    assertUuid(workspaceId, "workspaceId");
    const rows = await client`
      SELECT id FROM workspaces WHERE id = ${workspaceId} LIMIT 1
    `;
    if (!rows.length) {
      throw new LibraryError("NOT_FOUND", `Workspace not found: ${workspaceId}`);
    }
  }

  async function lockDocumentLifecycleHistory(tx: TransactionSql, workspaceId: string): Promise<void> {
    const [workspace] = await tx<{ owner_user_id: string }[]>`
      SELECT owner_user_id FROM workspaces WHERE id = ${workspaceId} LIMIT 1
    `;
    if (!workspace) return;
    await lockWorkspaceLearningHistory(tx, {
      workspaceId,
      ownerUserId: workspace.owner_user_id,
    });
  }

  async function loadBlocks(
    workspaceId: string,
    documentId: string,
  ): Promise<RevisionBlockSnapshot[]> {
    const rows = await sql<
      {
        id: string;
        type: string;
        position: number;
        content: Record<string, unknown>;
      }[]
    >`
      SELECT id, type, position, content
      FROM library_blocks
      WHERE workspace_id = ${workspaceId} AND document_id = ${documentId}
      ORDER BY position ASC
    `;
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      position: r.position,
      content: r.content,
    }));
  }

  async function replaceProjectionBlocks(
    tx: SqlClient,
    workspaceId: string,
    documentId: string,
    blocks: RevisionBlockSnapshot[],
  ): Promise<void> {
    await tx`
      DELETE FROM library_blocks
      WHERE workspace_id = ${workspaceId} AND document_id = ${documentId}
    `;
    for (const block of blocks) {
      await tx`
        INSERT INTO library_blocks (
          id, workspace_id, document_id, type, position, content
        ) VALUES (
          ${block.id},
          ${workspaceId},
          ${documentId},
          ${block.type},
          ${block.position},
          ${sql.json(block.content as never)}
        )
      `;
    }
  }

  async function insertRevision(
    tx: SqlClient,
    input: {
      workspaceId: string;
      documentId: string;
      revisionNumber: number;
      parentRevisionNumber: number | null;
      title: string;
      lifecycle: AssetLifecycle;
      reason: string;
      blocks: RevisionBlockSnapshot[];
      revisionId?: string;
    },
  ): Promise<void> {
    await tx`
      INSERT INTO library_revisions (
        id,
        workspace_id,
        document_id,
        revision_number,
        parent_revision_number,
        title,
        lifecycle,
        reason,
        blocks
      ) VALUES (
        COALESCE(${input.revisionId ?? null}::uuid, gen_random_uuid()),
        ${input.workspaceId},
        ${input.documentId},
        ${input.revisionNumber},
        ${input.parentRevisionNumber},
        ${input.title},
        ${input.lifecycle},
        ${input.reason},
        ${sql.json(input.blocks as never)}
      )
    `;
  }

  async function throwDocumentNotFound(
    client: Sql | TransactionSql,
    workspaceId: string,
    documentId: string,
  ): Promise<never> {
    // Distinguish missing vs workspace mismatch when the document exists elsewhere.
    const [existing] = await client`
      SELECT workspace_id, deleted_at FROM library_documents WHERE id = ${documentId} LIMIT 1
    `;
    if (existing && existing.workspace_id !== workspaceId) {
      throw new LibraryError(
        "WORKSPACE_MISMATCH",
        `Document ${documentId} is not in workspace ${workspaceId}`,
      );
    }
    throw new LibraryError("NOT_FOUND", `Document not found: ${documentId}`);
  }

  async function getDocumentRow(
    workspaceId: string,
    documentId: string,
    options: { includeDeleted?: boolean; forUpdate?: boolean } = {},
  ) {
    const includeDeleted = options.includeDeleted ?? false;
    const rows = options.forUpdate
      ? await sql`
          SELECT *
          FROM library_documents
          WHERE id = ${documentId} AND workspace_id = ${workspaceId}
          ${includeDeleted ? sql`` : sql`AND deleted_at IS NULL`}
          FOR UPDATE
        `
      : await sql`
          SELECT *
          FROM library_documents
          WHERE id = ${documentId} AND workspace_id = ${workspaceId}
          ${includeDeleted ? sql`` : sql`AND deleted_at IS NULL`}
        `;

    if (!rows.length) return throwDocumentNotFound(sql, workspaceId, documentId);
    const visible = await sql`SELECT ${openingNoteReadable(sql, workspaceId, sql`${documentId}::uuid`)} AS readable`;
    if (!visible[0]!.readable) throw new LibraryError("NOT_FOUND", "关联材料已永久删除，此笔记内容不可用。");
    return rows[0]!;
  }

  async function lockReferenceWorkspace(tx: TransactionSql, workspaceId: string): Promise<void> {
    // Match undo's workspace-before-document order, including the insert's workspace FK.
    const [workspace] = await tx`SELECT id FROM workspaces WHERE id = ${workspaceId} FOR KEY SHARE`;
    if (!workspace) throw new LibraryError("NOT_FOUND", `Workspace not found: ${workspaceId}`);
  }

  async function resolveSubject(
    tx: TransactionSql,
    subjectType: "document" | "block",
    subjectId: string,
  ): Promise<{ workspace_id: string; document_id: string }> {
    if (subjectType === "document") {
      const [document] = await tx<{ workspace_id: string; document_id: string }[]>`
        SELECT workspace_id, id AS document_id FROM library_documents WHERE id = ${subjectId} LIMIT 1
      `;
      if (!document) {
        throw new LibraryError("NOT_FOUND", `Document not found: ${subjectId}`);
      }
      return document;
    }

    const [block] = await tx<{ workspace_id: string; document_id: string }[]>`
      SELECT workspace_id, document_id FROM library_blocks WHERE id = ${subjectId} LIMIT 1
    `;
    if (!block) {
      throw new LibraryError("NOT_FOUND", `Block not found: ${subjectId}`);
    }
    return block;
  }

  async function lockActiveDocuments(tx: TransactionSql, workspaceId: string, documentIds: string[]): Promise<Set<string>> {
    const rows = await tx<{ id: string }[]>`
      SELECT id FROM library_documents
      WHERE workspace_id = ${workspaceId} AND id = ANY(${documentIds}::uuid[]) AND deleted_at IS NULL
      ORDER BY id FOR SHARE
    `;
    return new Set(rows.map(row => row.id));
  }

  async function ensureLiveSubject(
    tx: TransactionSql,
    workspaceId: string,
    subjectType: "document" | "block",
    subjectId: string,
    documentId: string,
    liveDocuments: Set<string>,
  ): Promise<void> {
    if (!liveDocuments.has(documentId)) {
      const message = subjectType === "document" ? `Document ${subjectId} is deleted`
        : `Block ${subjectId} belongs to a deleted document`;
      throw new LibraryError("NOT_FOUND", message);
    }

    if (subjectType === "block") {
      // A revision could have replaced the block while we waited for the document lock.
      const [block] = await tx`SELECT id FROM library_blocks
        WHERE id = ${subjectId} AND workspace_id = ${workspaceId} AND document_id = ${documentId}`;
      if (!block) throw new LibraryError("NOT_FOUND", `Block not found: ${subjectId}`);
    }
  }

  async function getRelationRecord(
    workspaceId: string,
    relationId: string,
  ): Promise<RelationRecord> {
    await ensureWorkspace(workspaceId);
    assertUuid(relationId, "relationId");
    const rows = await sql`
      SELECT *
      FROM library_relations
      WHERE workspace_id = ${workspaceId}
        AND id = ${relationId}
    `;
    if (!rows.length) {
      const any = await sql`
        SELECT workspace_id FROM library_relations WHERE id = ${relationId} LIMIT 1
      `;
      if (any.length && any[0]!.workspace_id !== workspaceId) {
        throw new LibraryError("WORKSPACE_MISMATCH", `Relation ${relationId} is not in workspace ${workspaceId}`);
      }
      throw new LibraryError("NOT_FOUND", `Relation ${relationId} not found`);
    }
    const row = rows[0]!;
    return {
      id: row.id as string,
      workspaceId: row.workspace_id as string,
      fromType: row.from_type as "document" | "block",
      fromId: row.from_id as string,
      toType: row.to_type as "document" | "block",
      toId: row.to_id as string,
      relationType: row.relation_type as string,
      source: (row.source ?? "manual") as "manual" | "wiki-link",
      createdAt: new Date(row.created_at as string),
    };
  }

  return {
    async createWorkspace(input) {
      assertUuid(input.id, "workspace.id");
      assertUuid(input.ownerUserId, "workspace.ownerUserId");
      await sql`
        INSERT INTO workspaces (id, owner_user_id)
        VALUES (${input.id}, ${input.ownerUserId})
        ON CONFLICT (id) DO NOTHING
      `;
    },

    async createDocument(input) {
      if (input.jobScope && input.jobScope.workspaceId !== input.workspaceId) {
        throw new LibraryError("CONFLICT", "job execution workspace differs from document workspace");
      }
      await ensureWorkspace(input.workspaceId);
      const lifecycle = input.lifecycle ?? "scratch";
      assertLifecycle(lifecycle);
      if (!input.title?.trim()) {
        throw new LibraryError("VALIDATION", "Document title is required");
      }
      const blocks = normalizeBlocks(input.blocks);
      const documentId = input.documentId ?? randomUUID();
      assertUuid(documentId, "documentId");

      await sql.begin(async (tx) => {
        const [workspace] = await tx<{ owner_user_id: string }[]>`
          SELECT owner_user_id FROM workspaces WHERE id = ${input.workspaceId} LIMIT 1
        `;
        if (!workspace) {
          throw new LibraryError("NOT_FOUND", `Workspace not found: ${input.workspaceId}`);
        }
        await lockWorkspaceLearningHistory(tx, {
          workspaceId: input.workspaceId,
          ownerUserId: workspace.owner_user_id,
        });
        if (input.jobScope) await lockOpeningJobExecution(tx, input.jobScope);
        await tx`
          INSERT INTO library_documents (
            id, workspace_id, title, lifecycle, schema_version, current_revision_number
          ) VALUES (
            ${documentId},
            ${input.workspaceId},
            ${input.title},
            ${lifecycle},
            1,
            1
          )
        `;
        await replaceProjectionBlocks(tx, input.workspaceId, documentId, blocks);
        await insertRevision(tx, {
          workspaceId: input.workspaceId,
          documentId,
          revisionNumber: 1,
          parentRevisionNumber: null,
          title: input.title,
          lifecycle,
          reason: "create",
          blocks,
        });
      });

      return this.getDocument({
        workspaceId: input.workspaceId,
        documentId,
      });
    },

    async getDocument(input) {
      const row = await getDocumentRow(input.workspaceId, input.documentId, {
        includeDeleted: input.includeDeleted,
      });
      const blocks = await loadBlocks(input.workspaceId, input.documentId);
      const answerKeys = shouldRedactAnswerKeys(input)
        ? await readAnswerKeys(input.workspaceId, [input.documentId])
        : undefined;
      return mapDocRow(
        row as {
          id: string;
          workspace_id: string;
          title: string;
          lifecycle: string;
          schema_version: number;
          current_revision_number: number;
          created_at: Date | string;
          updated_at: Date | string;
          deleted_at: Date | string | null;
        },
        answerKeys ? blocks.filter(excludeAnswerKeys(answerKeys.get(input.documentId.toLowerCase()))) : blocks,
      );
    },

    async getBlock(input) {
      await ensureWorkspace(input.workspaceId);
      const rows = await sql`
        SELECT b.id, b.document_id, b.type, b.position, b.content
        FROM library_blocks b
        JOIN library_documents d ON d.id = b.document_id
        WHERE b.id = ${input.blockId}
          AND b.workspace_id = ${input.workspaceId}
          ${input.includeDeleted ? sql`` : sql`AND d.deleted_at IS NULL`}
        LIMIT 1
      `;
      if (!rows.length) {
        const any = await sql`
          SELECT d.workspace_id
          FROM library_blocks b
          JOIN library_documents d ON d.id = b.document_id
          WHERE b.id = ${input.blockId}
          LIMIT 1
        `;
        if (any.length && any[0]!.workspace_id !== input.workspaceId) {
          throw new LibraryError("WORKSPACE_MISMATCH", `Block ${input.blockId} is not in workspace ${input.workspaceId}`);
        }
        throw new LibraryError("NOT_FOUND", `Block not found: ${input.blockId}`);
      }
      const row = rows[0]!;
      const document = await this.getDocument({
        workspaceId: input.workspaceId,
        documentId: row.document_id as string,
        includeDeleted: input.includeDeleted,
        includeAnswerKeys: input.includeAnswerKeys,
        redactAnswerKeys: input.redactAnswerKeys,
      });
      const visibleBlock = document.blocks.find((block) => block.id.toLowerCase() === String(row.id).toLowerCase());
      if (!visibleBlock) {
        throw new LibraryError("NOT_FOUND", `Block not found: ${input.blockId}`);
      }
      return {
        id: row.id as string,
        documentId: row.document_id as string,
        type: visibleBlock.type,
        position: visibleBlock.position,
        content: visibleBlock.content,
        document,
      };
    },

    async listDocuments(input) {
      await ensureWorkspace(input.workspaceId);
      const rows = await sql`
        SELECT *
        FROM library_documents
        WHERE workspace_id = ${input.workspaceId}
          AND deleted_at IS NULL
          AND ${openingNoteReadable(sql, input.workspaceId, sql`library_documents.id`)}
        ORDER BY updated_at DESC, id ASC
      `;
      const documents = await Promise.all(rows.map(async (row) => {
        const documentId = row.id as string;
        const blocks = await loadBlocks(input.workspaceId, documentId);
        return mapDocRow(
          row as {
            id: string;
            workspace_id: string;
            title: string;
            lifecycle: string;
            schema_version: number;
            current_revision_number: number;
            created_at: Date | string;
            updated_at: Date | string;
            deleted_at: Date | string | null;
          },
          blocks,
        );
      }));
      if (!shouldRedactAnswerKeys(input)) return documents;
      const answerKeys = await readAnswerKeys(input.workspaceId, documents.map(document => document.id));
      return documents.map(document => ({
        ...document, blocks: document.blocks.filter(excludeAnswerKeys(answerKeys.get(document.id.toLowerCase()))),
      }));
    },

    async updateDocument(input) {
      return sql.begin(async (tx) => {
        if (input.jobScope && input.jobScope.workspaceId !== input.workspaceId) {
          throw new LibraryError("CONFLICT", "job execution workspace differs from document workspace");
        }
        assertUuid(input.workspaceId, "workspaceId");
        const [workspace] = await tx<{ owner_user_id: string }[]>`
          SELECT owner_user_id FROM workspaces WHERE id = ${input.workspaceId} LIMIT 1
        `;
        if (!workspace) {
          throw new LibraryError("NOT_FOUND", `Workspace not found: ${input.workspaceId}`);
        }
        await lockWorkspaceLearningHistory(tx, {
          workspaceId: input.workspaceId,
          ownerUserId: workspace.owner_user_id,
        });
        return this.updateDocumentInTx(tx, input);
      });
    },

    async updateDocumentInTx(tx, input, revisionId) {
      if (input.jobScope && input.jobScope.workspaceId !== input.workspaceId) {
        throw new LibraryError("CONFLICT", "job execution workspace differs from document workspace");
      }
      await ensureWorkspace(input.workspaceId, tx);
      if (!Number.isInteger(input.expectedRevisionNumber) || input.expectedRevisionNumber <= 0) {
        throw new LibraryError(
          "VALIDATION",
          "expectedRevisionNumber must be a positive integer",
        );
      }
      const blocks = normalizeBlocks(input.blocks);

      if (input.jobScope) await lockOpeningJobExecution(tx, input.jobScope);
        const rows = await tx`
          SELECT *
          FROM library_documents
          WHERE id = ${input.documentId} AND workspace_id = ${input.workspaceId}
            AND deleted_at IS NULL
            AND ${openingNoteReadable(tx, input.workspaceId, tx`library_documents.id`)}
          FOR UPDATE
        `;
        if (!rows.length) {
          const any = await tx`
            SELECT workspace_id FROM library_documents WHERE id = ${input.documentId} LIMIT 1
          `;
          if (any.length && any[0]!.workspace_id !== input.workspaceId) {
            throw new LibraryError(
              "WORKSPACE_MISMATCH",
              `Document ${input.documentId} is not in workspace ${input.workspaceId}`,
            );
          }
          throw new LibraryError(
            "NOT_FOUND",
            `Document not found: ${input.documentId}`,
          );
        }

        const current = rows[0]!;
        const currentRevisionNumber = current.current_revision_number as number;
        if (input.expectedRevisionNumber !== currentRevisionNumber) {
          throw new LibraryError(
            "CONFLICT",
            `Document ${input.documentId} is at revision ${currentRevisionNumber}; expected ${input.expectedRevisionNumber}`,
          );
        }

        const nextTitle = input.title ?? (current.title as string);
        const nextLifecycle = (input.lifecycle ??
          current.lifecycle) as AssetLifecycle;
        assertLifecycle(nextLifecycle);
        try {
          assertLifecycleTransition(current.lifecycle as AssetLifecycle, nextLifecycle);
        } catch (error) {
          if (error instanceof LifecycleTransitionError) {
            throw new LibraryError("INVALID_LIFECYCLE_TRANSITION", error.message);
          }
          throw error;
        }
        if (!nextTitle.trim()) {
          throw new LibraryError("VALIDATION", "Document title is required");
        }

        const nextRevision = currentRevisionNumber + 1;
        const redactAnswerKeys = shouldRedactAnswerKeys(input);
        let persistedBlocks = blocks;
        let returnedBlocks = blocks;
        if (redactAnswerKeys) {
          const existingRows = await tx<{
            id: string;
            type: string;
            position: number;
            content: Record<string, unknown>;
          }[]>`
            SELECT id, type, position, content
            FROM library_blocks
            WHERE workspace_id = ${input.workspaceId} AND document_id = ${input.documentId}
            ORDER BY position ASC, id ASC
            FOR UPDATE
          `;
          const existingBlocks: RevisionBlockSnapshot[] = existingRows.map((r) => ({
            id: r.id,
            type: r.type,
            position: r.position,
            content: r.content,
          }));
          const answerKeys = await readAnswerKeys(input.workspaceId, [input.documentId], tx as unknown as SqlClient);
          const answerKeyIds = answerKeys.get(input.documentId.toLowerCase()) ?? [];
          const isVisibleExisting = excludeAnswerKeys(answerKeyIds);
          const protectedIds = collectProtectedBlockIds(existingBlocks, answerKeyIds);
          assertClientBlocksDoNotForgeProtected(input.blocks, protectedIds);
          persistedBlocks = mergePreservedProtectedBlocks(existingBlocks, blocks, isVisibleExisting);
          returnedBlocks = persistedBlocks.filter(isVisibleExisting);
        }

        const updated = await tx`
          UPDATE library_documents
          SET title = ${nextTitle},
              lifecycle = ${nextLifecycle},
              current_revision_number = ${nextRevision},
              updated_at = now()
          WHERE id = ${input.documentId} AND workspace_id = ${input.workspaceId}
          RETURNING *
        `;

        await replaceProjectionBlocks(
          tx,
          input.workspaceId,
          input.documentId,
          persistedBlocks,
        );
        await insertRevision(tx, {
          workspaceId: input.workspaceId,
          documentId: input.documentId,
          revisionNumber: nextRevision,
          parentRevisionNumber: current.current_revision_number as number,
          title: nextTitle,
          lifecycle: nextLifecycle,
          reason: input.reason ?? "edit",
          blocks: persistedBlocks,
          revisionId,
        });
        return mapDocRow(updated[0] as Parameters<typeof mapDocRow>[0], returnedBlocks);
    },

    async softDeleteDocument(input) {
      const result = await sql.begin(async (tx) => {
        await lockDocumentLifecycleHistory(tx, input.workspaceId);
        return tx`
          UPDATE library_documents
          SET deleted_at = now(), updated_at = now()
          WHERE id = ${input.documentId}
            AND workspace_id = ${input.workspaceId}
            AND deleted_at IS NULL
          RETURNING id
        `;
      });
      if (!result.length) {
        await getDocumentRow(input.workspaceId, input.documentId, {
          includeDeleted: true,
        });
        throw new LibraryError(
          "NOT_FOUND",
          `Document already deleted or missing: ${input.documentId}`,
        );
      }
    },

    async restoreDocument(input) {
      const result = await sql.begin(async (tx) => {
        await lockDocumentLifecycleHistory(tx, input.workspaceId);
        return tx`
          UPDATE library_documents
          SET deleted_at = NULL, updated_at = now()
          WHERE id = ${input.documentId}
            AND workspace_id = ${input.workspaceId}
            AND deleted_at IS NOT NULL
          RETURNING id
        `;
      });
      if (!result.length) {
        await getDocumentRow(input.workspaceId, input.documentId, {
          includeDeleted: true,
        });
        throw new LibraryError(
          "NOT_FOUND",
          `Document is not soft-deleted: ${input.documentId}`,
        );
      }
      return this.getDocument({
        workspaceId: input.workspaceId,
        documentId: input.documentId,
      });
    },

    async listRevisions(input) {
      // Ensure document is reachable in this workspace (including deleted).
      await getDocumentRow(input.workspaceId, input.documentId, {
        includeDeleted: true,
      });
      const rows = await sql`
        SELECT *
        FROM library_revisions
        WHERE document_id = ${input.documentId}
          AND workspace_id = ${input.workspaceId}
        ORDER BY revision_number ASC
      `;
      const answerKeys = await readAnswerKeys(input.workspaceId, [input.documentId]);
      const isVisibleBlock = excludeAnswerKeys(answerKeys.get(input.documentId.toLowerCase()));
      return rows.map((row) => {
        const revision = mapRevisionRow(
          row as {
            id: string;
            workspace_id: string;
            document_id: string;
            revision_number: number;
            parent_revision_number: number | null;
            title: string;
            lifecycle: string;
            reason: string;
            blocks: RevisionBlockSnapshot[];
            created_at: Date | string;
          },
        );
        return { ...revision, blocks: revision.blocks.filter(isVisibleBlock) };
      });
    },

    async getRevision(input) {
      await getDocumentRow(input.workspaceId, input.documentId, { includeDeleted: true });
      const rows = await sql`
        SELECT *
        FROM library_revisions
        WHERE document_id = ${input.documentId}
          AND workspace_id = ${input.workspaceId}
          AND revision_number = ${input.revisionNumber}
        LIMIT 1
      `;
      if (!rows.length) {
        throw new LibraryError(
          "NOT_FOUND",
          `Revision ${input.revisionNumber} not found for document ${input.documentId}`,
        );
      }
      return mapRevisionRow(
        rows[0] as {
          id: string;
          workspace_id: string;
          document_id: string;
          revision_number: number;
          parent_revision_number: number | null;
          title: string;
          lifecycle: string;
          reason: string;
          blocks: RevisionBlockSnapshot[];
          created_at: Date | string;
        },
      );
    },

    async createRelation(input) {
      await ensureWorkspace(input.workspaceId);
      if (!SUBJECT_TYPES.has(input.fromType) || !SUBJECT_TYPES.has(input.toType)) {
        throw new LibraryError("VALIDATION", "Invalid relation subject type");
      }
      if (!RELATION_TYPES.has(input.relationType as never)) {
        throw new LibraryError(
          "VALIDATION",
          `Invalid relation type: ${input.relationType}`,
        );
      }
      assertUuid(input.fromId, "fromId");
      assertUuid(input.toId, "toId");

      const rows = await sql.begin(async tx => {
        await lockReferenceWorkspace(tx, input.workspaceId);
        const from = await resolveSubject(tx, input.fromType, input.fromId);
        const to = await resolveSubject(tx, input.toType, input.toId);
        if (from.workspace_id !== input.workspaceId || to.workspace_id !== input.workspaceId) {
          throw new LibraryError("CROSS_WORKSPACE_REFERENCE", "Relations cannot cross workspace boundaries");
        }
        const documentIds = [...new Set([from.document_id, to.document_id])];
        const live = await lockActiveDocuments(tx, input.workspaceId, documentIds);
        await ensureLiveSubject(tx, input.workspaceId, input.fromType, input.fromId, from.document_id, live);
        await ensureLiveSubject(tx, input.workspaceId, input.toType, input.toId, to.document_id, live);
        return tx`
          INSERT INTO library_relations (
            workspace_id, from_type, from_id, to_type, to_id, relation_type, source
          ) VALUES (
            ${input.workspaceId},
            ${input.fromType},
            ${input.fromId},
            ${input.toType},
            ${input.toId},
            ${input.relationType},
            ${input.source ?? "manual"}
          )
          ON CONFLICT (workspace_id, from_type, from_id, to_type, to_id, relation_type)
          DO UPDATE SET
            relation_type = EXCLUDED.relation_type,
            source = CASE
              WHEN EXCLUDED.source = 'manual' THEN 'manual'
              ELSE library_relations.source
            END
          RETURNING *
        `;
      });

      const row = rows[0]!;
      return {
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        fromType: row.from_type as "document" | "block",
        fromId: row.from_id as string,
        toType: row.to_type as "document" | "block",
        toId: row.to_id as string,
        relationType: row.relation_type as string,
        source: (row.source ?? "manual") as "manual" | "wiki-link",
        createdAt: new Date(row.created_at as string),
      };
    },

    async listRelations(input) {
      await ensureWorkspace(input.workspaceId);
      const rows = await sql`
        SELECT *
        FROM library_relations
        WHERE workspace_id = ${input.workspaceId}
          AND (
            (from_type = ${input.subjectType} AND from_id = ${input.subjectId})
            OR (to_type = ${input.subjectType} AND to_id = ${input.subjectId})
          )
        ORDER BY created_at ASC
      `;
      return rows.map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        fromType: row.from_type as "document" | "block",
        fromId: row.from_id as string,
        toType: row.to_type as "document" | "block",
        toId: row.to_id as string,
        relationType: row.relation_type as string,
        source: (row.source ?? "manual") as "manual" | "wiki-link",
        createdAt: new Date(row.created_at as string),
      }));
    },

    async getRelation(input) {
      return getRelationRecord(input.workspaceId, input.relationId);
    },

    async updateRelationType(input) {
      await ensureWorkspace(input.workspaceId);
      assertUuid(input.relationId, "relationId");
      if (!RELATION_TYPES.has(input.relationType as never)) {
        throw new LibraryError("VALIDATION", `Invalid relation type: ${input.relationType}`);
      }
      try {
        const rows = await sql`
          UPDATE library_relations
          SET relation_type = ${input.relationType},
              source = 'manual'
          WHERE workspace_id = ${input.workspaceId}
            AND id = ${input.relationId}
          RETURNING *
        `;
        if (!rows.length) {
          await getRelationRecord(input.workspaceId, input.relationId);
          throw new LibraryError("NOT_FOUND", `Relation ${input.relationId} not found`);
        }
        const row = rows[0]!;
        return {
          id: row.id as string,
          workspaceId: row.workspace_id as string,
          fromType: row.from_type as "document" | "block",
          fromId: row.from_id as string,
          toType: row.to_type as "document" | "block",
          toId: row.to_id as string,
          relationType: row.relation_type as string,
          source: (row.source ?? "manual") as "manual" | "wiki-link",
          createdAt: new Date(row.created_at as string),
        };
      } catch (error) {
        if ((error as { code?: string }).code === "23505") {
          throw new LibraryError("CONFLICT", "A relation with these endpoints and type already exists");
        }
        throw error;
      }
    },

    async deleteRelation(input) {
      await ensureWorkspace(input.workspaceId);
      assertUuid(input.relationId, "relationId");
      const rows = await sql`
        DELETE FROM library_relations
        WHERE workspace_id = ${input.workspaceId}
          AND id = ${input.relationId}
        RETURNING id
      `;
      if (!rows.length) {
        await getRelationRecord(input.workspaceId, input.relationId);
        throw new LibraryError("NOT_FOUND", `Relation ${input.relationId} not found`);
      }
    },

    async syncWikiLinkRelations(input) {
      await ensureWorkspace(input.workspaceId);
      assertUuid(input.documentId, "documentId");
      const targetDocumentIds = [...new Set(input.targetDocumentIds)];
      for (const targetDocumentId of targetDocumentIds) {
        assertUuid(targetDocumentId, "targetDocumentId");
      }
      const documentIds = [...new Set([input.documentId, ...targetDocumentIds].map(id => id.toLowerCase()))];
      let indexed = 0;
      await sql.begin(async (tx) => {
        await lockReferenceWorkspace(tx, input.workspaceId);
        const documents = await tx<{ id: string; deleted_at: Date | null; readable: boolean }[]>`
          SELECT d.id, d.deleted_at, ${openingNoteReadable(tx, input.workspaceId, tx`d.id`)} AS readable
          FROM library_documents d
          WHERE d.workspace_id = ${input.workspaceId} AND d.id = ANY(${documentIds}::uuid[])
          ORDER BY d.id FOR SHARE OF d
        `;
        const byId = new Map(documents.map(row => [row.id, row]));
        const source = byId.get(input.documentId.toLowerCase());
        if (!source) return throwDocumentNotFound(tx, input.workspaceId, input.documentId);
        if (source.deleted_at !== null) {
          throw new LibraryError("NOT_FOUND", `Document not found: ${input.documentId}`);
        }
        if (!source.readable) {
          throw new LibraryError("NOT_FOUND", "关联材料已永久删除，此笔记内容不可用。");
        }

        const liveTargetDocumentIds = new Set<string>();
        for (const targetDocumentId of targetDocumentIds) {
          const target = byId.get(targetDocumentId.toLowerCase());
          if (!target) return throwDocumentNotFound(tx, input.workspaceId, targetDocumentId);
          if (target.deleted_at !== null) continue;
          if (!target.readable) {
            throw new LibraryError("NOT_FOUND", "关联材料已永久删除，此笔记内容不可用。");
          }
          liveTargetDocumentIds.add(target.id);
        }

        const existing = await tx`
          SELECT id, to_id
          FROM library_relations
          WHERE workspace_id = ${input.workspaceId}
            AND from_type = 'document'
            AND from_id = ${input.documentId}
            AND to_type = 'document'
            AND relation_type = 'references'
            AND source = 'wiki-link'
        `;
        for (const row of existing) {
          if (!liveTargetDocumentIds.has(row.to_id as string)) {
            await tx`
              DELETE FROM library_relations
              WHERE workspace_id = ${input.workspaceId} AND id = ${row.id}
            `;
          }
        }

        for (const targetDocumentId of liveTargetDocumentIds) {
          const inserted = await tx`
            INSERT INTO library_relations (
              workspace_id, from_type, from_id, to_type, to_id, relation_type, source
            ) VALUES (
              ${input.workspaceId}, 'document', ${input.documentId},
              'document', ${targetDocumentId}, 'references', 'wiki-link'
            )
            ON CONFLICT (workspace_id, from_type, from_id, to_type, to_id, relation_type)
            DO NOTHING
            RETURNING id
          `;
          if (inserted.length) indexed += 1;
        }
      });
      return { indexed };
    },

    async setProperty(input) {
      await ensureWorkspace(input.workspaceId);
      if (!SUBJECT_TYPES.has(input.subjectType)) {
        throw new LibraryError("VALIDATION", "Invalid property subject type");
      }
      if (!VALUE_TYPES.has(input.valueType)) {
        throw new LibraryError(
          "VALIDATION",
          `Invalid property value type: ${input.valueType}`,
        );
      }
      if (!input.key?.trim()) {
        throw new LibraryError("VALIDATION", "Property key is required");
      }
      assertUuid(input.subjectId, "subjectId");

      const rows = await sql.begin(async tx => {
        await lockReferenceWorkspace(tx, input.workspaceId);
        const subject = await resolveSubject(tx, input.subjectType, input.subjectId);
        if (subject.workspace_id !== input.workspaceId) {
          throw new LibraryError(
            "WORKSPACE_MISMATCH",
            `Subject ${input.subjectId} is not in workspace ${input.workspaceId}`,
          );
        }

        // Light value-type enforcement.
        if (input.valueType === "string" && typeof input.value !== "string") {
          throw new LibraryError("VALIDATION", "string property requires string value");
        }
        if (input.valueType === "number" && typeof input.value !== "number") {
          throw new LibraryError("VALIDATION", "number property requires number value");
        }
        if (input.valueType === "boolean" && typeof input.value !== "boolean") {
          throw new LibraryError("VALIDATION", "boolean property requires boolean value");
        }

        const live = await lockActiveDocuments(tx, input.workspaceId, [subject.document_id]);
        await ensureLiveSubject(tx, input.workspaceId, input.subjectType, input.subjectId, subject.document_id, live);
        return tx`
          INSERT INTO library_properties (
            workspace_id, subject_type, subject_id, key, value_type, value
          ) VALUES (
            ${input.workspaceId},
            ${input.subjectType},
            ${input.subjectId},
            ${input.key},
            ${input.valueType},
            ${tx.json(input.value as never)}
          )
          ON CONFLICT (workspace_id, subject_type, subject_id, key)
          DO UPDATE SET
            value_type = EXCLUDED.value_type,
            value = EXCLUDED.value,
            updated_at = now()
          RETURNING *
        `;
      });

      const row = rows[0]!;
      return {
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        subjectType: row.subject_type as "document" | "block",
        subjectId: row.subject_id as string,
        key: row.key as string,
        valueType: row.value_type as PropertyRecord["valueType"],
        value: row.value,
        createdAt: new Date(row.created_at as string),
        updatedAt: new Date(row.updated_at as string),
      };
    },

    async listProperties(input) {
      await ensureWorkspace(input.workspaceId);
      const rows = await sql`
        SELECT *
        FROM library_properties
        WHERE workspace_id = ${input.workspaceId}
          AND subject_type = ${input.subjectType}
          AND subject_id = ${input.subjectId}
        ORDER BY key ASC
      `;
      return rows.map((row) => ({
        id: row.id as string,
        workspaceId: row.workspace_id as string,
        subjectType: row.subject_type as "document" | "block",
        subjectId: row.subject_id as string,
        key: row.key as string,
        valueType: row.value_type as PropertyRecord["valueType"],
        value: row.value,
        createdAt: new Date(row.created_at as string),
        updatedAt: new Date(row.updated_at as string),
      }));
    },

    async searchLibrary(input) {
      await ensureWorkspace(input.workspaceId);
      const query = input.query.trim();
      if (!query) return [];
      const tokens = normalizeSearchText(query).split(" ").filter(Boolean);
      if (!tokens.length) return [];
      const requestedLimit = input.limit ?? 20;
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 50) {
        throw new LibraryError("VALIDATION", "Search limit must be an integer between 1 and 50");
      }
      const answerKeyFilter = visibleSearchBlockCondition(sql, input);
      const documentConditions = tokens.map((token) => {
        const pattern = wrapLikePattern(token);
        return sql`(
          to_tsvector('simple', d.title) @@ plainto_tsquery('simple', ${token})
          OR d.title ILIKE ${pattern}
          OR EXISTS (
            SELECT 1 FROM library_blocks b
            WHERE b.document_id = d.id
              AND ${answerKeyFilter}
              AND (
                to_tsvector('simple', b.content::text) @@ plainto_tsquery('simple', ${token})
                OR b.content::text ILIKE ${pattern}
              )
          )
          OR EXISTS (
            SELECT 1 FROM library_properties p
            WHERE p.workspace_id = d.workspace_id
              AND p.subject_type = 'document'
              AND p.subject_id = d.id
              AND (
                to_tsvector('simple', p.value::text) @@ plainto_tsquery('simple', ${token})
                OR p.value::text ILIKE ${pattern}
              )
          )
        )`;
      });

      const documentRows = await sql<{
        id: string;
        title: string;
        lifecycle: string;
        course_memberships: Array<{ id: string; title: string }> | null;
        blocks: Array<{ content: Record<string, unknown> }> | null;
        properties: Array<{ key: string; value: unknown }> | null;
      }[]>`
        SELECT d.id, d.title, d.lifecycle,
          COALESCE(
            jsonb_agg(DISTINCT jsonb_build_object('id', m.course_id, 'title', c.title))
              FILTER (WHERE c.id IS NOT NULL),
            '[]'::jsonb
          ) AS course_memberships,
          blocks.rows AS blocks,
          properties.rows AS properties
        FROM library_documents d
        LEFT JOIN course_asset_memberships m
          ON m.workspace_id = d.workspace_id
          AND m.asset_type = 'document'
          AND m.asset_id = d.id
        LEFT JOIN courses c ON c.id = m.course_id
          AND c.archived_at IS NULL
        LEFT JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object('content', b.content) ORDER BY b.position) AS rows
          FROM library_blocks b
          WHERE b.workspace_id = d.workspace_id AND b.document_id = d.id
            AND ${answerKeyFilter}
        ) blocks ON true
        LEFT JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object('key', p.key, 'value', p.value)) AS rows
          FROM library_properties p
          WHERE p.workspace_id = d.workspace_id
            AND p.subject_type = 'document'
            AND p.subject_id = d.id
        ) properties ON true
        WHERE d.workspace_id = ${input.workspaceId}
          AND d.deleted_at IS NULL
          AND ${openingNoteReadable(sql, input.workspaceId, sql`d.id`)}
          AND (${documentConditions.reduce((query, condition, index) =>
            index === 0 ? condition : sql`${query} OR ${condition}`,
          )})
        GROUP BY d.id, d.title, d.lifecycle, d.updated_at, blocks.rows, properties.rows
        ORDER BY d.updated_at DESC
      `;

      const documents = documentRows.map((row) => {
        const blocks = Array.isArray(row.blocks) ? row.blocks : [];
        const propertyRows = Array.isArray(row.properties) ? row.properties : [];
        const tagRow = propertyRows.find((property) => property.key === "tags");
        const tags = Array.isArray(tagRow?.value)
          ? tagRow.value.filter((tag): tag is string => typeof tag === "string")
          : [];
        return {
          id: row.id as string,
          type: "document" as const,
          title: row.title as string,
          body: blocks.map((block) => extractSearchableText(block.content)).join(" ").trim(),
          tags,
          lifecycle: row.lifecycle as AssetLifecycle,
          courseMemberships: Array.isArray(row.course_memberships) ? row.course_memberships : [],
        };
      });

      const courseConditions = tokens.map((token) => {
        const pattern = wrapLikePattern(token);
        return sql`(
          to_tsvector('simple', c.title) @@ plainto_tsquery('simple', ${token})
          OR c.title ILIKE ${pattern}
          OR to_tsvector('simple', c.description) @@ plainto_tsquery('simple', ${token})
          OR c.description ILIKE ${pattern}
        )`;
      });
      const courseRows = await sql<{ id: string; title: string; description: string }[]>`
        SELECT c.id, c.title, c.description
        FROM courses c
        WHERE c.workspace_id = ${input.workspaceId}
          AND c.archived_at IS NULL
          AND (${courseConditions.reduce((query, condition, index) =>
            index === 0 ? condition : sql`${query} OR ${condition}`,
          )})
        ORDER BY c.updated_at DESC
      `;
      const courses: SearchLibraryRow[] = courseRows.map((row) => ({
        id: row.id as string,
        type: "course",
        title: row.title as string,
        body: row.description as string,
        tags: [],
      }));

      return [...documents, ...courses];
    },
  };
}
