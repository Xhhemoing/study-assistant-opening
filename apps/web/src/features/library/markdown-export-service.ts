import {
  markdownExportRequestSchema,
  uuidSchema,
  type LossEntry,
  type MarkdownExportResponse,
} from "@aistudy/contracts";
import {
  createLibraryRepository,
  hasForgedOrProtectedBlock,
  LibraryError,
  memoryOnlyRefSourceIds,
  noteOriginTurnIds,
  openingCredentialMemoriesAvailable,
  openingSnippetOriginsAvailable,
  parseNoteContextProvenanceRefs,
  type DocumentRecord,
} from "@aistudy/database";
import { exportMarkdownBundle, libraryBlockSourceReferences, libraryDocumentToPortable } from "@aistudy/domain";
import type { Sql, TransactionSql } from "postgres";
import type { Principal } from "../../lib/authorization";
import {
  ApiError,
  getDocumentForPrincipal,
  listDocumentsForPrincipal,
  type AuthRuntime,
} from "../auth/service";

const unavailableSource = "来源已删除或不可用，相关内容已省略。";
const readOptions = { redactAnswerKeys: true } as const;
const noProtectedIds = new Set<string>();
type Relation = Awaited<ReturnType<AuthRuntime["library"]["listRelations"]>>[number];

export async function exportMarkdownForPrincipal(
  runtime: AuthRuntime,
  principal: Principal,
  body: unknown,
): Promise<MarkdownExportResponse> {
  const { documentId } = markdownExportRequestSchema.parse(body ?? {});
  // The library reads and the export-only source checks must see the same revisions and exclusions.
  return runtime.sql.begin("isolation level repeatable read read only", async (tx) => {
    const reader = { ...runtime, library: createLibraryRepository(tx as Sql) };
    const documents = documentId
      ? [await getDocumentForPrincipal(reader, principal, documentId, readOptions)]
      : await listDocumentsForPrincipal(reader, principal, readOptions);
    const targets = new Map<string, Promise<DocumentRecord | null>>(
      documents.map((doc) => [`document:${doc.id}`, Promise.resolve(doc)]),
    );
    const projections = new Map<string, Promise<SourceProjection>>();
    const relationLists = new Map<string, Promise<Relation[]>>();
    const readRelations = (id: string) => {
      const cached = relationLists.get(id);
      if (cached) return cached;
      const relations = reader.library.listRelations({ workspaceId: principal.workspaceId, subjectType: "document", subjectId: id });
      relationLists.set(id, relations);
      return relations;
    };
    const readTarget = (type: "document" | "block", id: string) => {
      const key = `${type}:${id}`;
      const cached = targets.get(key);
      if (cached) return cached;
      const target = readRelatedDocument(reader, principal, type, id);
      targets.set(key, target);
      return target;
    };
    const project = (doc: DocumentRecord) => {
      const cached = projections.get(doc.id);
      if (cached) return cached;
      const projection = projectSources(tx, principal, doc);
      projections.set(doc.id, projection);
      return projection;
    };
    // A note derived from another withheld note can contain the same private material.
    const titleAvailable = async (target: DocumentRecord, blockId?: string) => {
      const visited = new Set<string>();
      const pending = [target];
      while (pending.length) {
        const doc = pending.pop()!;
        if (visited.has(doc.id)) continue;
        visited.add(doc.id);
        const sources = await project(doc);
        if (sources.withhold || sources.filtered || (doc.id === target.id && blockId && !sources.blocks.some((block) => block.id === blockId))) return false;
        for (const relation of await readRelations(doc.id)) {
          if (relation.workspaceId !== principal.workspaceId || relation.fromType !== "document" || relation.fromId !== doc.id
            || !relationLabel(relation.relationType, true)) continue;
          const source = await readTarget(relation.toType, relation.toId);
          if (!source) return false;
          pending.push(source);
        }
      }
      return true;
    };
    const parts = await Promise.all(documents.map(async (doc) => {
      const sources = await project(doc);
      const subject = { workspaceId: principal.workspaceId, subjectType: "document" as const, subjectId: doc.id };
      const [properties, relations] = sources.withhold ? [[], []] : await Promise.all([
        reader.library.listProperties(subject), readRelations(doc.id),
      ]);
      const projected = await Promise.all(relations.map(async (relation) => {
        const outgoing = relation.fromType === "document" && relation.fromId === doc.id;
        const relatedId = outgoing ? relation.toId : relation.fromId;
        const relatedType = outgoing ? relation.toType : relation.fromType;
        const label = relationLabel(relation.relationType, outgoing);
        if (relation.workspaceId !== principal.workspaceId || !label) return {};
        const target = await readTarget(relatedType, relatedId);
        if (!target || !await titleAvailable(target, relatedType === "block" ? relatedId : undefined)) {
          return { unavailable: true, withhold: outgoing };
        }
        return relatedType === "document" ? { note: `${label}《${target.title}》` } : {};
      }));
      const withhold = sources.withhold || projected.some((relation) => relation.withhold);
      const redactMetadata = withhold || sources.filtered;
      const filtered = redactMetadata || projected.some((relation) => relation.unavailable);
      const footnotes = withhold ? [unavailableSource] : [
        ...(filtered ? [unavailableSource] : []), ...sources.footnotes,
        ...projected.flatMap((relation) => relation.note ? [relation.note] : []),
      ];
      return {
        document: libraryDocumentToPortable({
          id: doc.id,
          title: redactMetadata ? "出处不可用的笔记" : doc.title,
          tags: redactMetadata ? [] : tagsFrom(properties),
          blocks: withhold ? [] : sources.blocks,
          footnotes,
        }),
        losses: documentLosses(doc.id, properties, projected.some((relation) => !relation.note)),
      };
    }));
    const exported = exportMarkdownBundle(parts.map((part) => part.document));
    return {
      format: "markdown" as const,
      markdown: exported.markdown,
      manifest: exported.manifest,
      lossReport: {
        claimedLossless: false as const,
        losses: [...exported.lossReport.losses, ...parts.flatMap((part) => part.losses)],
      },
    };
  });
}

async function readRelatedDocument(runtime: AuthRuntime, principal: Principal, type: "document" | "block", id: string) {
  try {
    if (type === "document") return await getDocumentForPrincipal(runtime, principal, id, readOptions);
    return (await runtime.library.getBlock({ workspaceId: principal.workspaceId, blockId: id, ...readOptions })).document;
  } catch (error) {
    if (error instanceof LibraryError && (error.code === "NOT_FOUND" || error.code === "WORKSPACE_MISMATCH")) return null;
    if (error instanceof ApiError && error.code === "WORKSPACE_FORBIDDEN") return null;
    throw error;
  }
}

function relationLabel(type: string, outgoing: boolean): string | undefined {
  switch (type) {
    case "references": return outgoing ? "引用笔记" : "被笔记引用";
    case "supports": return outgoing ? "支持笔记" : "由笔记支持";
    case "embeds": return outgoing ? "嵌入笔记" : "被笔记嵌入";
    case "derived_from": return outgoing ? "源自笔记" : "衍生笔记";
  }
}

type SourceRef = { sourceId: string | null; version: number | null; chunkId: string | null; page: number | null };
type SourceProjection = {
  withhold: boolean;
  filtered: boolean;
  footnotes: string[];
  blocks: (DocumentRecord["blocks"][number] & { footnotes: string[] })[];
};

async function projectSources(tx: TransactionSql, principal: Principal, doc: DocumentRecord): Promise<SourceProjection> {
  const scope = { workspaceId: principal.workspaceId, ownerUserId: principal.userId };
  const docRefs = await readDocumentRefs(tx, scope, doc.id);
  const blockRefs = doc.blocks.map((block) => ({ block, ...scanBlockSources(block) })).filter((block) => !block.sealed);
  const refs = new Map<string, SourceRef>();
  for (const ref of [...docRefs, ...blockRefs.flatMap((block) => block.refs)]) {
    if (ref) refs.set(JSON.stringify(ref), ref);
  }
  const resolved = await readSourceNotes(tx, scope.workspaceId, refs);
  const noteFor = (ref: SourceRef | null) => ref ? resolved.get(JSON.stringify(ref)) : undefined;
  const notesFor = (items: (SourceRef | null)[]) => items.flatMap((ref) => noteFor(ref) ?? []);
  const withhold = docRefs.some((ref) => !noteFor(ref)) || blockRefs.some((block) => block.linked && block.refs.some((ref) => !noteFor(ref)));
  const blocks = blockRefs.flatMap(({ block, refs }) =>
    refs.some((ref) => !noteFor(ref)) ? [] : [{ ...block, footnotes: notesFor(refs) }],
  );
  return { withhold, filtered: blocks.length !== blockRefs.length, blocks, footnotes: notesFor(docRefs) };
}

async function readDocumentRefs(tx: TransactionSql, scope: { workspaceId: string; ownerUserId: string }, documentId: string) {
  const [provenance] = await tx<{ context_source_refs: unknown }[]>`SELECT context_source_refs FROM opening_note_provenance
    WHERE workspace_id=${scope.workspaceId} AND document_id=${documentId}`;
  const raw = provenance ? provenance.context_source_refs : [];
  const parsed = parseNoteContextProvenanceRefs(raw);
  if (!parsed) return [null];
  const originTurnIds = noteOriginTurnIds(raw);
  const memoryIds = parsed.find((ref) => "memoryDependencyIds" in ref)?.memoryDependencyIds ?? [];
  if (!await openingSnippetOriginsAvailable(tx, scope, originTurnIds)
    || !await openingCredentialMemoriesAvailable(tx, scope, memoryIds, memoryOnlyRefSourceIds(parsed))) return [null];

  const refs = (raw as unknown[]).filter((ref) => record(ref)?.sourceId !== undefined).map(sourceRef);
  const links = await tx<{ source_refs: unknown; origin_json: unknown }[]>`SELECT source_refs, origin_json
    FROM opening_learning_asset_links WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
    AND asset_type='document' AND asset_id=${documentId} ORDER BY created_at,id`;
  for (const link of links) {
    refs.push(...(Array.isArray(link.source_refs) ? link.source_refs.map(sourceRef) : [null]));
    if (record(link.origin_json)?.sourceId != null) refs.push(sourceRef(link.origin_json));
  }
  if (originTurnIds.length) {
    const turns = await tx<{ citations: unknown }[]>`SELECT t.citations FROM opening_turns t
      JOIN opening_conversations c ON c.id=t.conversation_id AND c.workspace_id=t.workspace_id
      WHERE t.workspace_id=${scope.workspaceId} AND c.owner_user_id=${scope.ownerUserId}
        AND t.id=ANY(${originTurnIds}::uuid[]) ORDER BY t.id`;
    for (const { citations } of turns) {
      if (!Array.isArray(citations)) continue;
      for (const citation of citations) {
        const ref = sourceRef(citation);
        if (ref && refs.some((pin) => pin?.sourceId === ref.sourceId && pin?.version === ref.version)) refs.push(ref);
      }
    }
  }
  return refs;
}

async function readSourceNotes(tx: TransactionSql, workspaceId: string, refs: Map<string, SourceRef>) {
  const keys = [...refs.keys()];
  const requests = [...refs.values()].map((ref, index) => ({ ...ref, index }));
  if (!requests.length) return new Map<string, string>();
  const rows = await tx<{ index: number; title: string; page: number | null }[]>`SELECT r.index, s.name AS title,
      COALESCE(c.page, r.page) AS page
    FROM jsonb_to_recordset(${tx.json(requests)}::jsonb) AS r(index integer, "sourceId" uuid, version integer, "chunkId" uuid, page integer)
    LEFT JOIN opening_source_chunks c ON c.id=r."chunkId"
    JOIN opening_sources s ON s.id=COALESCE(r."sourceId", c.source_id) AND s.workspace_id=${workspaceId}
    LEFT JOIN opening_source_versions v ON v.source_id=s.id AND v.workspace_id=s.workspace_id
      AND v.version=COALESCE(r.version,c.source_version,s.version)
    WHERE s.upload_state='uploaded' AND v.availability IS DISTINCT FROM 'unavailable'
      AND (s.version=COALESCE(r.version,c.source_version,s.version) OR v.availability='available')
      AND (r."chunkId" IS NULL OR (c.source_id=s.id AND c.source_version=COALESCE(r.version,c.source_version,s.version)))
      AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id)`;
  return new Map(rows.map(({ index, title, page }) => [keys[index]!, page ? `${title}，第 ${page} 页` : title]));
}

function scanBlockSources(block: DocumentRecord["blocks"][number]) {
  const refs: (SourceRef | null)[] = libraryBlockSourceReferences(block) === null ? [null] : [];
  let linked = false;
  const pending: unknown[] = [block.content];
  for (let i = 0; i < pending.length; i += 1) {
    const value = pending[i];
    if (Array.isArray(value)) { for (const child of value) pending.push(child); continue; }
    if (typeof value === "string") {
      // Legacy study notes store a viewer link in a separate paragraph beside the excerpt.
      for (const match of value.matchAll(/(?:\/opening\/library\?|\/api\/opening\/sources\/)[^\s<>"')\]]+/gu)) {
        const url = new URL(match[0].replaceAll("&amp;", "&"), "http://localhost");
        const sourceId = url.searchParams.get("source") ?? url.pathname.split("/")[4];
        if (!sourceId) continue;
        linked = true;
        refs.push(sourceRef({ sourceId, version: url.searchParams.get("version"),
          page: url.searchParams.get("page") ?? new URLSearchParams(url.hash.slice(1)).get("page") }));
      }
      continue;
    }
    const item = record(value);
    if (!item) continue;
    // BlockNote may nest a protected node inside a visible library block.
    if (hasForgedOrProtectedBlock([item], noProtectedIds)) return { refs: [], linked: false, sealed: true };
    if (item.sourceId != null || item.chunkId != null) refs.push(sourceRef(item));
    if (Array.isArray(item.citedChunkIds)) {
      for (const chunkId of item.citedChunkIds) refs.push(sourceRef({ chunkId }));
    } else if (item.citedChunkIds != null) refs.push(null);
    for (const child of Object.values(item)) pending.push(child);
  }
  return { refs, linked, sealed: false };
}

function sourceRef(value: unknown): SourceRef | null {
  const item = record(value);
  if (!item) return null;
  const sourceId = uuid(item.sourceId), chunkId = uuid(item.chunkId);
  const rawVersion = item.sourceVersion ?? item.version;
  const version = integer(rawVersion);
  if ((!sourceId && !chunkId) || (item.sourceId != null && !sourceId) || (item.chunkId != null && !chunkId)
    || (rawVersion != null && version === null)) return null;
  const page = integer(item.page);
  return { sourceId, chunkId, version, page: page && page > 0 ? page : null };
}

function uuid(value: unknown) {
  const parsed = uuidSchema.safeParse(typeof value === "string" ? value.trim().toLowerCase() : value);
  return parsed.success ? parsed.data : null;
}

function integer(value: unknown) {
  const parsed = typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  return typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 0 && parsed <= 2_147_483_647 ? parsed : null;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function tagsFrom(properties: Array<{ key: string; valueType: string; value: unknown }>): string[] {
  const property = properties.find((item) => item.key === "tags");
  if (!property || property.valueType !== "json" || !Array.isArray(property.value)) return [];
  return property.value.filter((tag): tag is string => typeof tag === "string");
}

function documentLosses(
  documentId: string,
  properties: Array<{ key: string }>,
  hasUnprojectedRelations: boolean,
): LossEntry[] {
  const losses: LossEntry[] = [];
  if (hasUnprojectedRelations) {
    losses.push({
      code: "relations",
      feature: "relations",
      message: "Some document relations are omitted from Markdown.",
      documentId,
    });
  }
  if (properties.some((property) => property.key !== "tags" && property.key !== "opening:snippet-direct-turn")) {
    losses.push({
      code: "custom-properties",
      feature: "properties",
      message: "Custom properties other than tags are omitted from Markdown.",
      documentId,
    });
  }
  return losses;
}
