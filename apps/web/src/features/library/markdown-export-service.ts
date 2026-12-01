import {
  markdownExportRequestSchema,
  uuidSchema,
  WRITING_META_PROPERTY_KEY,
  type LossEntry,
  type MarkdownExportResponse,
} from "@aistudy/contracts";
import {
  createLibraryRepository,
  createOpeningSourceChunksRepository,
  hasForgedOrProtectedBlock,
  LibraryError,
  memoryOnlyRefSourceIds,
  noteOriginTurnIds,
  openingCredentialMemoriesAvailable,
  openingSnippetOriginsAvailable,
  parseNoteContextProvenanceRefs,
  type DocumentRecord,
} from "@aistudy/database";
import {
  buildImplicitAiMetadata,
  exportMarkdownBundle,
  libraryBlockSourceReferences,
  libraryDocumentToPortable,
  notePublicationMetadata,
} from "@aistudy/domain";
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
type Relation = Awaited<ReturnType<AuthRuntime["library"]["listRelations"]>>[number];
type Properties = Awaited<ReturnType<AuthRuntime["library"]["listProperties"]>>;
type Dependency = { type: "document" | "block"; id: string; checkCopiedAnswers?: boolean };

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
    const propertyLists = new Map<string, Promise<Properties>>();
    const relationLists = new Map<string, Promise<Relation[]>>();
    const dependencies = new Map<string, Promise<Dependency[] | null>>();
    const protectedAnswers = new Map<string, Promise<boolean>>();
    const answerMetadata = new Map<string, Promise<AnswerMetadata>>();
    const scope = { workspaceId: principal.workspaceId, ownerUserId: principal.userId };
    const readSourceNotes = createSourceNoteReader(tx, scope);
    const readAnswers = (id: string) => {
      const cached = answerMetadata.get(id);
      if (cached) return cached;
      const pending = readAnswerMetadata(tx, scope.workspaceId, id);
      answerMetadata.set(id, pending);
      return pending;
    };
    const readProperties = (id: string) => {
      const cached = propertyLists.get(id);
      if (cached) return cached;
      const properties = reader.library.listProperties({ workspaceId: scope.workspaceId, subjectType: "document", subjectId: id });
      propertyLists.set(id, properties);
      return properties;
    };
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
      const projection = readAnswers(doc.id).then((answers) => projectSources(tx, scope, doc, answers, readSourceNotes));
      projections.set(doc.id, projection);
      return projection;
    };
    const readDependencies = (doc: DocumentRecord) => {
      const cached = dependencies.get(doc.id);
      if (cached) return cached;
      const pending = Promise.all([readProperties(doc.id), readRelations(doc.id)])
        .then(([properties, relations]) => contentDependencies(tx, doc, properties, relations));
      dependencies.set(doc.id, pending);
      return pending;
    };
    const hasProtectedAnswers = (doc: DocumentRecord) => {
      const cached = protectedAnswers.get(doc.id);
      if (cached) return cached;
      const pending = readAnswers(doc.id).then(({ ids }) => hasRedactedAnswerBlocks(tx, doc, ids));
      protectedAnswers.set(doc.id, pending);
      return pending;
    };
    const titleAvailable = async (target: DocumentRecord, blockId?: string, checkTarget = true) => {
      const visited = new Set<string>();
      const pending: Array<{ doc: DocumentRecord; blockId?: string; checkProjection: boolean }> = [
        { doc: target, blockId, checkProjection: checkTarget },
      ];
      while (pending.length) {
        const { doc, blockId, checkProjection } = pending.pop()!;
        if (checkProjection) {
          const sources = await project(doc);
          if (sources.withhold || sources.filtered || (blockId && !sources.blocks.some((block) => block.id === blockId))) return false;
        }
        if (visited.has(doc.id)) continue;
        visited.add(doc.id);
        const links = await readDependencies(doc);
        if (!links) return false;
        for (const link of links) {
          const source = await readTarget(link.type, link.id);
          if (!source || (link.checkCopiedAnswers && await hasProtectedAnswers(source))) return false;
          pending.push({ doc: source, blockId: link.type === "block" ? link.id : undefined, checkProjection: true });
        }
      }
      return true;
    };
    const parts = await Promise.all(documents.map(async (doc) => {
      const sources = await project(doc);
      const relations = await readRelations(doc.id);
      const withhold = sources.withhold || !await titleAvailable(doc, undefined, false);
      const properties = withhold ? [] : await readProperties(doc.id);
      const projected = withhold ? [] : await Promise.all(relations.map(async (relation) => {
        const outgoing = relation.fromType === "document" && relation.fromId === doc.id;
        const relatedId = outgoing ? relation.toId : relation.fromId;
        const relatedType = outgoing ? relation.toType : relation.fromType;
        const label = relationLabel(relation.relationType, outgoing);
        if (relation.workspaceId !== principal.workspaceId || !label) return {};
        const target = await readTarget(relatedType, relatedId);
        if (!target || !await titleAvailable(target, relatedType === "block" ? relatedId : undefined)) {
          return { unavailable: true };
        }
        return relatedType === "document" ? { note: `${label}《${target.title}》` } : {};
      }));
      const redactMetadata = withhold || sources.filtered;
      const filtered = redactMetadata || projected.some((relation) => relation.unavailable);
      const footnotes = withhold ? [unavailableSource] : [
        ...(filtered ? [unavailableSource] : []), ...sources.footnotes,
        ...projected.flatMap((relation) => relation.note ? [relation.note] : []),
      ];
      const hasUnprojectedRelations = (withhold ? relations.length > 0 : projected.some((relation) => !relation.note))
        || await hasBlockEndpointRelations(tx, doc);
      return {
        withhold,
        document: libraryDocumentToPortable({
          id: doc.id,
          title: redactMetadata ? "出处不可用的笔记" : doc.title,
          tags: redactMetadata ? [] : tagsFrom(properties),
          blocks: withhold ? [] : sources.blocks,
          footnotes,
        }),
        losses: documentLosses(doc.id, properties, hasUnprojectedRelations),
      };
    }));
    const singleVisibleDocumentId = parts.length === 1 && !parts[0]?.withhold
      ? documents[0]?.id
      : undefined;
    const aiMetadata = buildImplicitAiMetadata({
      kind: "export",
      generatedAt: new Date().toISOString(),
      ...(singleVisibleDocumentId ? { contentId: singleVisibleDocumentId } : {}),
    });
    const exported = exportMarkdownBundle(
      parts.map((part) => part.document),
      { aiMetadata },
    );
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

async function hasBlockEndpointRelations(tx: TransactionSql, doc: DocumentRecord) {
  const [row] = await tx<{ related: boolean }[]>`SELECT EXISTS (
    SELECT 1 FROM library_relations r
    JOIN library_blocks b ON b.workspace_id=r.workspace_id AND (
      (r.from_type='block' AND r.from_id=b.id) OR (r.to_type='block' AND r.to_id=b.id)
    )
    WHERE b.workspace_id=${doc.workspaceId} AND b.document_id=${doc.id}
  ) AS related`;
  return row?.related === true;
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

async function contentDependencies(tx: TransactionSql, doc: DocumentRecord, properties: Properties, relations: Relation[]) {
  const outgoing = relations.filter((relation) => relation.workspaceId === doc.workspaceId
    && relation.fromType === "document" && relation.fromId === doc.id);
  const ancestors = new Set<string>();
  for (const property of properties) {
    if (property.key !== WRITING_META_PROPERTY_KEY && property.key !== "opening:writing-variant") continue;
    const meta = record(property.value);
    const group = uuid(meta?.workGroupId);
    const parent = uuid(meta?.parentDocumentId);
    if (!group || (meta?.parentDocumentId != null && !parent) || parent === doc.id) return null;
    if (parent) ancestors.add(parent);
    if (group !== doc.id) ancestors.add(group);
  }
  const [initial] = await tx<{ reason: string }[]>`SELECT reason FROM library_revisions
    WHERE workspace_id=${doc.workspaceId} AND document_id=${doc.id}
      AND revision_number=1 AND parent_revision_number IS NULL`;
  const verifiedCopy = initial?.reason === "derived-variant-public-blocks";
  const writingVariant = ancestors.size > 0 || initial?.reason === "derived-variant" || verifiedCopy;
  const derived = outgoing.filter((relation) => relation.relationType === "derived_from");
  if (writingVariant && !ancestors.size && !derived.length) return null;
  const links = new Map<string, Dependency>();
  for (const relation of outgoing) if (relation.relationType === "embeds") {
    links.set(`${relation.toType}:${relation.toId}`, { type: relation.toType, id: relation.toId });
  }
  for (const relation of derived) {
    links.set(`${relation.toType}:${relation.toId}`, {
      type: relation.toType, id: relation.toId, checkCopiedAnswers: writingVariant && !verifiedCopy,
    });
  }
  for (const id of ancestors) links.set(`document:${id}`, { type: "document", id, checkCopiedAnswers: !verifiedCopy });
  return [...links.values()];
}

async function hasRedactedAnswerBlocks(tx: TransactionSql, doc: DocumentRecord, ids: ReadonlySet<string>) {
  // An older copy can contain answers that only survive in a parent revision.
  const snapshots = await tx<{ revision: number | null; blocks: unknown }[]>`
    SELECT NULL::int AS revision,
      COALESCE(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'content', content)), '[]'::jsonb) AS blocks
    FROM library_blocks WHERE workspace_id=${doc.workspaceId} AND document_id=${doc.id}
    UNION ALL SELECT revision_number, blocks
    FROM library_revisions WHERE workspace_id=${doc.workspaceId} AND document_id=${doc.id}`;
  return snapshots.some(({ revision, blocks }) => !Array.isArray(blocks)
    || (revision === null && blocks.length !== doc.blocks.length)
    || containsProtectedAnswer(blocks, ids));
}

type NoteProvenance = { workspace_id: string; context_source_refs: unknown };
type AnswerMetadata = { provenance: NoteProvenance | undefined; ids: ReadonlySet<string> };

async function readAnswerMetadata(tx: TransactionSql, workspaceId: string, documentId: string): Promise<AnswerMetadata> {
  const [[provenance], specs] = await Promise.all([
    tx<NoteProvenance[]>`SELECT workspace_id, context_source_refs FROM opening_note_provenance WHERE document_id=${documentId}`,
    tx<{ block_order: unknown }[]>`SELECT block_order FROM opening_teaching_activity_specs
      WHERE workspace_id=${workspaceId} AND document_id=${documentId}`,
  ]);
  const raw = provenance?.workspace_id === workspaceId ? provenance.context_source_refs : undefined;
  const ids = new Set(Array.isArray(raw) ? raw.flatMap((ref) => notePublicationMetadata(ref)?.answerKeyBlockIds ?? []) : []);
  for (const { block_order } of specs) {
    if (!Array.isArray(block_order)) continue;
    for (const block of block_order) {
      const id = record(block)?.blockId;
      if (typeof id === "string" && hasForgedOrProtectedBlock([block], ids)) ids.add(id.toLowerCase());
    }
  }
  return { provenance, ids };
}

type ExportScope = { workspaceId: string; ownerUserId: string };
type SourceRef = { sourceId: string | null; version: number | null; chunkId: string | null; page: number | null };
type VisibleChunks = { ids: Set<string>; pageCounts: Map<number, number> };
type SourceProjection = {
  withhold: boolean;
  filtered: boolean;
  footnotes: string[];
  blocks: (DocumentRecord["blocks"][number] & { footnotes: string[] })[];
};

async function projectSources(tx: TransactionSql, scope: ExportScope, doc: DocumentRecord,
  answers: AnswerMetadata, readSourceNotes: ReturnType<typeof createSourceNoteReader>): Promise<SourceProjection> {
  const docRefs = await readDocumentRefs(tx, scope, doc.id, answers.provenance);
  if (docRefs.includes(null)) return { withhold: true, filtered: false, blocks: [], footnotes: [] };
  const blockRefs = doc.blocks.filter((block) => !containsProtectedAnswer(block, answers.ids))
    .map((block) => ({ block, ...scanBlockSources(block) }));
  const refs = new Map<string, SourceRef>();
  for (const ref of [...docRefs, ...blockRefs.flatMap((block) => block.refs)]) {
    if (ref) refs.set(JSON.stringify(ref), ref);
  }
  const resolved = await readSourceNotes(refs);
  const noteFor = (ref: SourceRef | null) => ref ? resolved.get(JSON.stringify(ref)) : undefined;
  const notesFor = (items: (SourceRef | null)[]) => items.flatMap((ref) => noteFor(ref) ?? []);
  const withhold = docRefs.some((ref) => !noteFor(ref)) || blockRefs.some((block) => block.linked && block.refs.some((ref) => !noteFor(ref)));
  const blocks = blockRefs.flatMap(({ block, refs }) =>
    refs.some((ref) => !noteFor(ref)) ? [] : [{ ...block, footnotes: notesFor(refs) }],
  );
  return { withhold, filtered: blocks.length !== blockRefs.length, blocks, footnotes: notesFor(docRefs) };
}

async function readDocumentRefs(tx: TransactionSql, scope: ExportScope, documentId: string, provenance?: NoteProvenance) {
  if (provenance && provenance.workspace_id !== scope.workspaceId) return [null];
  const raw = provenance ? provenance.context_source_refs : [];
  const parsed = parseNoteContextProvenanceRefs(raw);
  if (!parsed) return [null];
  const originTurnIds = noteOriginTurnIds(raw);
  const memoryIds = parsed.find((ref) => "memoryDependencyIds" in ref)?.memoryDependencyIds ?? [];
  if (!await openingSnippetOriginsAvailable(tx, scope, originTurnIds)
    || !await openingCredentialMemoriesAvailable(tx, scope, memoryIds, memoryOnlyRefSourceIds(parsed))) return [null];

  const refs = (raw as unknown[]).filter((ref) => record(ref)?.sourceId !== undefined).map(sourceRef);
  refs.push(...await readTeachingRefs(tx, scope, documentId));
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

async function readTeachingRefs(tx: TransactionSql, scope: ExportScope, documentId: string) {
  const rows = await tx<{ admitted: boolean; private_exam: boolean | null; source_refs: unknown; source_ids: string[] | null }[]>`
    SELECT u.workspace_id=${scope.workspaceId} AND u.owner_user_id=${scope.ownerUserId} AS admitted,
      (u.generation_config #>> '{extras,kind}'='course_exam' OR EXISTS (
        SELECT 1 FROM opening_exam_sprints s WHERE s.workspace_id=u.workspace_id AND s.owner_user_id=u.owner_user_id
        AND s.pack_snapshot @> jsonb_build_object('requests', jsonb_build_array(jsonb_build_object('id', u.generation_config #>> '{extras,requestId}')))
        AND u.generation_config #>> '{extras,requestId}' IS NOT NULL
      )) AS private_exam, '[]'::jsonb AS source_refs, ARRAY[]::uuid[] AS source_ids
    FROM opening_teaching_units u WHERE u.document_id=${documentId}
    UNION ALL
    SELECT spec.workspace_id=${scope.workspaceId} AND spec.owner_user_id=${scope.ownerUserId}
        AND a.workspace_id=spec.workspace_id AND a.owner_user_id=spec.owner_user_id
        AND u.workspace_id=spec.workspace_id AND u.owner_user_id=spec.owner_user_id,
      (u.generation_config #>> '{extras,kind}'='course_exam' OR spec.generation_config #>> '{extras,kind}'='course_exam'
        OR a.create_intent->>'kind'='course_exam' OR EXISTS (
          SELECT 1 FROM opening_exam_sprints s WHERE s.workspace_id=a.workspace_id AND s.owner_user_id=a.owner_user_id
            AND s.pack_snapshot @> jsonb_build_object('requests',
              jsonb_build_array(jsonb_build_object('activityId', a.id::text)))
        )), spec.source_refs, a.source_ids
    FROM opening_teaching_activity_specs spec
    JOIN opening_teaching_units u ON u.id=spec.teaching_unit_id
    JOIN opening_teaching_activities a ON a.id=spec.activity_id
    WHERE spec.document_id=${documentId} OR u.document_id=${documentId}`;
  return rows.flatMap(({ admitted, private_exam, source_refs, source_ids }) => {
    if (!admitted || private_exam || !Array.isArray(source_refs) || !Array.isArray(source_ids)) return [null];
    const explicit = source_refs.map(sourceRef);
    const citedIds = new Set(explicit.map((ref) => ref?.sourceId));
    return [...explicit, ...source_ids.filter((id) => !citedIds.has(id)).map((sourceId) => sourceRef({ sourceId }))];
  });
}

function createSourceNoteReader(tx: TransactionSql, scope: ExportScope) {
  const repository = createOpeningSourceChunksRepository(tx as Sql);
  const versions = new Map<string, Promise<VisibleChunks>>();
  const readChunks = (id: string, version: number) => {
    const key = `${id}:${version}`;
    const cached = versions.get(key);
    if (cached) return cached;
    const chunks = repository.listChunksAtVersion(scope, id, version).then((rows) => {
      const ids = new Set<string>();
      const pageCounts = new Map<number, number>();
      for (const row of rows) {
        ids.add(row.id);
        if (row.page !== null) pageCounts.set(row.page, (pageCounts.get(row.page) ?? 0) + 1);
      }
      return { ids, pageCounts };
    });
    versions.set(key, chunks);
    return chunks;
  };
  return (refs: Map<string, SourceRef>) => readSourceNotes(tx, scope.workspaceId, refs, readChunks);
}

async function readSourceNotes(tx: TransactionSql, workspaceId: string, refs: Map<string, SourceRef>,
  readChunks: (id: string, version: number) => Promise<VisibleChunks>) {
  const keys = [...refs.keys()];
  const requests = [...refs.values()].map((ref, index) => ({ ...ref, index }));
  if (!requests.length) return new Map<string, string>();
  const rows = await tx<{ index: number; title: string; page: number | null; source_id: string; source_version: number;
    pdf: boolean; chunk_id: string | null; page_chunks: number | null; page_has_seal: boolean }[]>`SELECT r.index, s.name AS title,
      COALESCE(c.page, r.page) AS page, s.id AS source_id, COALESCE(r.version,c.source_version,s.version) AS source_version,
      s.mime='application/pdf' AS pdf, c.id AS chunk_id,
      CASE WHEN c.id IS NULL AND r.page IS NOT NULL AND s.mime='application/pdf' THEN (
        SELECT count(*)::int FROM opening_source_chunks p WHERE p.source_id=s.id
          AND p.source_version=COALESCE(r.version,s.version) AND p.page=r.page
      ) END AS page_chunks,
      EXISTS (
        SELECT 1 FROM opening_pdf_parse_segments seal
        WHERE r."chunkId" IS NULL AND s.mime='application/pdf'
          AND seal.workspace_id=s.workspace_id AND seal.source_id=s.id
          AND seal.source_version=COALESCE(r.version,s.version)
          AND seal.parser_profile='pdf-publication-page-seal-v1' AND seal.state='ready'
          AND seal.page_start=r.page AND seal.page_end=r.page
          AND (seal.pages->0->>'hadSealedContent'='true' OR seal.pages->0->>'sectionSealedAtEnd'='true'
            OR seal.pages->0->>'inlineSealedAtEnd'='true' OR seal.pages->0->>'inlineProofBoundaryPendingAtEnd'='true'
            OR seal.pages->0->>'publicationSealUnknown'='true')
      ) AS page_has_seal
    FROM jsonb_to_recordset(${tx.json(requests)}::jsonb) AS r(index integer, "sourceId" uuid, version integer, "chunkId" uuid, page integer)
    LEFT JOIN opening_source_chunks c ON c.id=r."chunkId"
    JOIN opening_sources s ON s.id=COALESCE(r."sourceId", c.source_id) AND s.workspace_id=${workspaceId}
    LEFT JOIN opening_source_versions v ON v.source_id=s.id AND v.workspace_id=s.workspace_id
      AND v.version=COALESCE(r.version,c.source_version,s.version)
    WHERE s.upload_state='uploaded' AND v.availability IS DISTINCT FROM 'unavailable'
      AND (s.version=COALESCE(r.version,c.source_version,s.version) OR v.availability='available')
      AND (r."chunkId" IS NULL OR (c.source_id=s.id AND c.source_version=COALESCE(r.version,c.source_version,s.version)))
      AND (r."chunkId" IS NULL OR r.page IS NULL OR c.page=r.page)
      AND NOT EXISTS (SELECT 1 FROM opening_privacy_exclusions e WHERE e.workspace_id=s.workspace_id AND e.source_id=s.id)`;
  const notes = new Map<string, string>();
  for (const { index, title, page, source_id, source_version, pdf, chunk_id, page_chunks, page_has_seal } of rows) {
    if (chunk_id) {
      const visible = await readChunks(source_id, source_version);
      if (!visible.ids.has(chunk_id)) continue;
    } else if (pdf && page !== null) {
      // A reparse can leave only public chunks even when an older excerpt quoted sealed text.
      if (page_has_seal || !page_chunks) continue;
      const visible = await readChunks(source_id, source_version);
      if (visible.pageCounts.get(page) !== page_chunks) continue;
    }
    notes.set(keys[index]!, page ? `${title}，第 ${page} 页` : title);
  }
  return notes;
}

function* nestedValues(root: unknown) {
  const pending = [root];
  for (let index = 0; index < pending.length; index += 1) {
    const value = pending[index];
    yield value;
    if (value && typeof value === "object") {
      for (const child of Object.values(value)) pending.push(child);
    }
  }
}

function containsProtectedAnswer(root: unknown, ids: ReadonlySet<string>) {
  for (const value of nestedValues(root)) {
    if (hasForgedOrProtectedBlock([value], ids)) return true;
  }
  return false;
}

function scanBlockSources(block: DocumentRecord["blocks"][number]) {
  const refs: (SourceRef | null)[] = libraryBlockSourceReferences(block) === null ? [null] : [];
  let linked = false;
  for (const value of nestedValues(block.content)) {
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
    if (item.sourceId != null || item.chunkId != null) refs.push(sourceRef(item));
    if (Array.isArray(item.citedChunkIds)) {
      for (const chunkId of item.citedChunkIds) refs.push(sourceRef({ chunkId }));
    } else if (item.citedChunkIds != null) refs.push(null);
  }
  return { refs, linked };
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
  if (item.page != null && (!page || page < 1)) return null;
  return { sourceId, chunkId, version, page };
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
