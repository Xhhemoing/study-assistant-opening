import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MarkdownExportResponse, WritingWorkspaceView } from "@aistudy/contracts";
import { applyMigrations, createOpeningSourceChunksRepository, createOpeningTeachingActivitiesRepository, createOpeningTeachingContentRepository, createSqlClient } from "@aistudy/database";
import { POST as register } from "../../../apps/web/src/app/api/auth/register/route";
import { POST as createDocument } from "../../../apps/web/src/app/api/documents/route";
import { GET as listRevisions } from "../../../apps/web/src/app/api/documents/[id]/revisions/route";
import { POST as exportMarkdown } from "../../../apps/web/src/app/api/exports/markdown/route";
import { POST as commandWriting } from "../../../apps/web/src/app/api/opening/writing/[documentId]/route";
import { createAuthRuntime } from "../../../apps/web/src/features/auth/service";
import { setAuthRuntimeForTests } from "../../../apps/web/src/server/runtime";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for markdown export handler tests");
}

const cookieName = "aistudy_session";

function request(path: string, method: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("markdown export route", () => {
  const sql = createSqlClient(databaseUrl);
  let runtime: ReturnType<typeof createAuthRuntime> | undefined;

  beforeAll(async () => {
    await applyMigrations(sql);
    runtime = createAuthRuntime({
      databaseUrl,
      authSecret: "markdown-export-handler-secret-32ch",
      sessionCookieSecure: false,
      sessionTtlSeconds: 3600,
      authCookieName: cookieName,
    });
    setAuthRuntimeForTests(runtime);
  });

  beforeEach(async () => {
    await sql`TRUNCATE learning_events, card_review_states, cards, sessions, workspaces, users RESTART IDENTITY CASCADE`;
  });

  afterAll(async () => {
    setAuthRuntimeForTests(null);
    await runtime?.close();
    await sql.end({ timeout: 5 });
  });

  async function user(label: string) {
    const response = await register(
      request("/api/auth/register", "POST", undefined, {
        email: `${label}-${randomUUID()}@example.com`,
        password: "password123",
        displayName: label,
        adultConfirmed: true,
      }),
    );
    expect(response.status, response.status === 201 ? undefined : await response.text()).toBe(201);
    const token = response.headers.get("set-cookie")!.match(/aistudy_session=([^;]+)/)![1];
    return `${cookieName}=${token}`;
  }

  async function create(session: string, title: string, blocks: unknown[] = [{
    id: randomUUID(), type: "paragraph", content: { text: "独立正文" },
  }]) {
    const response = await createDocument(request("/api/documents", "POST", session, { title, blocks }));
    expect(response.status).toBe(201);
    return (await response.json() as { document: { id: string; workspaceId: string } }).document;
  }

  async function exportNote(cookie: string, documentId?: string): Promise<MarkdownExportResponse> {
    const response = await exportMarkdown(request("/api/exports/markdown", "POST", cookie, documentId ? { documentId } : undefined));
    expect(response.status).toBe(200);
    return response.json();
  }

  async function createLegacyVariant(workspaceId: string, title: string, text: string) {
    const id = randomUUID();
    const block = { id: randomUUID(), type: "paragraph", position: 0, content: { text } };
    await sql.begin(async (tx) => {
      await tx`INSERT INTO library_documents(id,workspace_id,title,lifecycle,current_revision_number)
        VALUES(${id},${workspaceId},${title},'scratch',1)`;
      await tx`INSERT INTO library_blocks(id,workspace_id,document_id,type,position,content)
        VALUES(${block.id},${workspaceId},${id},${block.type},${block.position},${tx.json(block.content)})`;
      await tx`INSERT INTO library_revisions(workspace_id,document_id,revision_number,title,lifecycle,reason,blocks)
        VALUES(${workspaceId},${id},1,${title},'scratch','derived-variant',${tx.json([block])})`;
    });
    return { id, workspaceId };
  }

  async function addSource(id: string, workspaceId: string, title: string) {
    await sql`INSERT INTO opening_sources(id,workspace_id,name,mime,bytes,sha256,version,upload_state,parse_state)
      VALUES(${id},${workspaceId},${title},'application/pdf',1,${"a".repeat(64)},1,'uploaded','ready')`;
  }

  it("requires authentication and derives workspace from the session", async () => {
    expect((await exportMarkdown(request("/api/exports/markdown", "POST"))).status).toBe(401);
    const cookie = await user("owner");
    const created = await createDocument(
      request("/api/documents", "POST", cookie, {
        title: "导数笔记",
        blocks: [{ id: randomUUID(), type: "paragraph", content: { text: "极限定义" } }],
      }),
    );
    const documentId = (await created.json() as { document: { id: string } }).document.id;
    const exported = await exportMarkdown(
      request("/api/exports/markdown", "POST", cookie, {
        documentId,
        workspaceId: randomUUID(),
      }),
    );
    expect(exported.status).toBe(200);
    const body = await exported.json() as {
      format: string;
      markdown: string;
      manifest: { blockIdentities: Array<{ blockId: string }> };
      lossReport: { claimedLossless: boolean };
    };
    expect(body.format).toBe("markdown");
    expect(body.lossReport.claimedLossless).toBe(false);
    expect(body.markdown).toContain("极限定义");
    expect(body.manifest.blockIdentities.length).toBeGreaterThan(0);
  });

  it("rejects exporting a document from another workspace", async () => {
    const owner = await user("owner");
    const other = await user("other");
    const created = await createDocument(
      request("/api/documents", "POST", owner, {
        title: "私有笔记",
        blocks: [{ id: randomUUID(), type: "paragraph", content: { text: "secret" } }],
      }),
    );
    const documentId = (await created.json() as { document: { id: string } }).document.id;
    const denied = await exportMarkdown(
      request("/api/exports/markdown", "POST", other, { documentId, workspaceId: randomUUID() }),
    );
    expect(denied.status).toBe(403);
  });

  it("projects admitted sources and relations and removes withdrawn content throughout the export", async () => {
    const cookie = await user("reader");
    const otherCookie = await user("other-reader");
    const visibleSource = randomUUID(), withdrawnSource = randomUUID(), foreignSource = randomUUID();
    const publicBlock = randomUUID(), withdrawnBlock = randomUUID(), foreignBlock = randomUUID();
    const chunk = randomUUID();
    const relatedBlock = randomUUID();
    const related = await create(cookie, "辅助讲义笔记", [{ id: relatedBlock, type: "paragraph", content: { text: "辅助说明" } }]);
    const foreign = await create(otherCookie, "跨区文档");
    const host = await create(cookie, "核对稿", [
      { id: publicBlock, type: "paragraph", content: { text: "保留正文", citedChunkIds: [chunk] } },
      { id: withdrawnBlock, type: "attachment", content: {
        text: "撤回摘录", filename: "withdrawn-original.pdf", href: "private/stored-object",
        citationBinding: { refs: [{ sourceId: withdrawnSource, sourceVersion: 1, page: 3 }] },
      } },
      { id: foreignBlock, type: "paragraph", content: { text: "跨区摘录", sourceId: foreignSource } },
    ]);
    const derived = await create(cookie, "撤回正文标题", [
      { id: randomUUID(), type: "paragraph", content: { text: "整篇受撤回出处约束" } },
    ]);
    const relay = await create(cookie, "间接撤回标题", [
      { id: randomUUID(), type: "paragraph", content: { text: "间接撤回摘录" } },
    ]);
    const softDeleted = await create(cookie, "已删除原件标题");
    const embedded = await create(cookie, "间接嵌入标题", [
      { id: randomUUID(), type: "paragraph", content: { text: "间接嵌入正文" } },
    ]);
    for (const [id, workspace, name] of [
      [visibleSource, host.workspaceId, "高数讲义"],
      [withdrawnSource, host.workspaceId, "withdrawn-original.pdf"],
      [foreignSource, foreign.workspaceId, "foreign-original.pdf"],
    ] as const) {
      await addSource(id, workspace, name);
    }
    await sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text,image_object_key)
      VALUES(${chunk},${visibleSource},1,11,'不复制原文','private/chunk-object')`;
    await sql`INSERT INTO opening_privacy_exclusions(workspace_id,source_id) VALUES(${host.workspaceId},${withdrawnSource})`;
    await sql`INSERT INTO opening_note_provenance(document_id,workspace_id,context_source_refs) VALUES
      (${host.id},${host.workspaceId},${sql.json([{ sourceId: visibleSource, sourceVersion: 1 }])}),
      (${derived.id},${host.workspaceId},${sql.json([{ sourceId: withdrawnSource, sourceVersion: 1 }])})`;
    await sql`INSERT INTO library_properties(workspace_id,subject_type,subject_id,key,value_type,value) VALUES
      (${host.workspaceId},'document',${host.id},'opening:snippet-direct-turn','string',${sql.json("internal")}),
      (${derived.workspaceId},'document',${derived.id},'tags','json',${sql.json(["撤回标签"])}),
      (${related.workspaceId},'document',${related.id},'tags','json',${sql.json(["独立标签"])})`;
    await sql`UPDATE library_documents SET deleted_at=now() WHERE id=${softDeleted.id}`;
    await sql`INSERT INTO library_relations(workspace_id,from_type,from_id,to_type,to_id,relation_type) VALUES
      (${host.workspaceId},'document',${host.id},'document',${related.id},'references'),
      (${host.workspaceId},'document',${relay.id},'document',${derived.id},'derived_from'),
      (${host.workspaceId},'document',${embedded.id},'block',${withdrawnBlock},'embeds'),
      (${host.workspaceId},'document',${related.id},'document',${softDeleted.id},'references'),
      (${host.workspaceId},'document',${related.id},'document',${softDeleted.id},'supports')`;

    const response = await exportMarkdown(request("/api/exports/markdown", "POST", cookie));
    expect(response.status).toBe(200);
    const result = await response.json() as MarkdownExportResponse;
    expect(result.markdown).toContain("保留正文[^");
    expect(result.markdown).toMatch(/\[\^\d+\]: 高数讲义，第 11 页/u);
    expect(result.markdown).toContain("引用笔记《辅助讲义笔记》");
    expect(result.markdown).toContain("辅助说明");
    expect(result.markdown).toContain("独立标签");
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/撤回摘录|withdrawn-original|foreign-original|跨区摘录|跨区文档|private\/|整篇受撤回|撤回正文标题|撤回标签|不复制原文|间接撤回|间接嵌入|已删除原件标题/u);
    expect(result.manifest.attachments).toEqual([]);
    expect(result.manifest.sourceFiles).toEqual([]);
    expect(result.manifest.blockIdentities.map((block) => block.blockId).sort()).toEqual([publicBlock, relatedBlock].sort());
    expect(result.lossReport.losses.map(({ documentId, code }) => ({ documentId, code }))).toEqual(expect.arrayContaining([
      { documentId: related.id, code: "relations" },
      { documentId: relay.id, code: "relations" },
      { documentId: derived.id, code: "relations" },
      { documentId: embedded.id, code: "relations" },
      { documentId: host.id, code: "relations" },
    ]));
    expect(result.lossReport.losses).toHaveLength(5);
  });

  it("hides historical answer IDs and live answer blocks in revisions and Markdown", async () => {
    const cookie = await user("owner");
    const historical = randomUUID(), live = randomUUID(), visible = randomUUID();
    const created = await createDocument(request("/api/documents", "POST", cookie, {
      title: "Learner note",
      blocks: [
        { id: historical, type: "paragraph", content: { text: "Historical answer secret" } },
        { id: live, type: "answer_key", content: { text: "Live answer secret" } },
        { id: visible, type: "paragraph", content: { text: "Public explanation" } },
      ],
    }));
    expect(created.status).toBe(201);
    const { document } = await created.json() as { document: { id: string; workspaceId: string } };
    await sql`INSERT INTO opening_note_provenance(document_id,workspace_id,context_source_refs)
      VALUES(${document.id},${document.workspaceId},${sql.json([{ answerKeyBlockIds: [historical] }])})`;

    const revisions = await listRevisions(request(`/api/documents/${document.id}/revisions`, "GET", cookie), {
      params: Promise.resolve({ id: document.id }),
    });
    const one = await exportMarkdown(request("/api/exports/markdown", "POST", cookie, { documentId: document.id }));
    const all = await exportMarkdown(request("/api/exports/markdown", "POST", cookie));
    for (const result of [revisions, one, all]) {
      expect(result.status).toBe(200);
      const wire = await result.text();
      expect(wire).toContain("Public explanation");
      expect(wire).not.toMatch(/Historical answer secret|Live answer secret/);
      expect(wire).not.toContain(historical);
      expect(wire).not.toContain(live);
    }
  });

  it("copies only public writing blocks and withholds legacy copies of historical answers", async () => {
    const cookie = await user("writer");
    const historical = randomUUID(), live = randomUUID(), solution = randomUUID();
    const nested = randomUUID(), nestedKey = randomUUID(), historicalChild = randomUUID();
    const original = await create(cookie, "Original draft", [
      { id: historical, type: "paragraph", content: { text: "Unlabelled private answer" } },
      { id: randomUUID(), type: "paragraph", content: { text: "Public opening paragraph" } },
      { id: live, type: "answer_key", content: { text: "Typed private answer" } },
      { id: solution, type: "solution", content: { text: "Typed private solution" } },
      { id: nested, type: "paragraph", content: {
        children: [{ type: "bulletListItem", children: [{ type: "solution", content: [{ text: "Nested private answer" }] }] }],
      } },
      { id: nestedKey, type: "paragraph", content: {
        blockNoteContent: [{ id: historicalChild, type: "paragraph", content: "Historical nested private answer" }],
      } },
      { id: randomUUID(), type: "paragraph", content: { text: "Public closing paragraph" } },
    ]);
    await sql`INSERT INTO opening_note_provenance(document_id,workspace_id,context_source_refs)
      VALUES(${original.id},${original.workspaceId},${sql.json([{ answerKeyBlockIds: [historical, historicalChild] }])})`;
    const direct = await exportNote(cookie, original.id);
    expect(direct.markdown).toContain("Public opening paragraph");
    expect(JSON.stringify(direct)).not.toMatch(/private answer|private solution/iu);
    expect(direct.manifest.blockIdentities.map(({ blockId }) => blockId)).not.toContain(nestedKey);
    const derive = (focusBlockId?: string) => commandWriting(request(`/api/opening/writing/${original.id}`, "POST", cookie, {
      action: "derive_variant", expectedRevisionNumber: 1, variantLabel: "Copy", focusBlockId,
    }), { params: Promise.resolve({ documentId: original.id }) });
    for (const id of [historical, live, solution, nested, nestedKey, historicalChild, randomUUID()]) {
      const denied = await derive(id);
      expect(denied.status).toBe(404);
      expect(await denied.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    }
    const response = await derive();
    expect(response.status).toBe(200);
    const { workspace } = await response.json() as { workspace: WritingWorkspaceView };
    expect(workspace.currentVariant.focusBlockId).toBeNull();
    const copied = await sql`SELECT id,position,type,content FROM library_blocks
      WHERE document_id=${workspace.currentDocumentId} ORDER BY position`;
    expect(copied).toEqual([
      { id: expect.any(String), position: 0, type: "paragraph", content: { text: "Public opening paragraph" } },
      { id: expect.any(String), position: 1, type: "paragraph", content: { text: "Public closing paragraph" } },
    ]);
    const revisions = await sql`SELECT revision_number,reason,blocks FROM library_revisions
      WHERE document_id=${workspace.currentDocumentId}`;
    expect(revisions).toEqual([{ revision_number: 1, reason: "derived-variant-public-blocks", blocks: copied }]);

    const legacy = await createLegacyVariant(original.workspaceId, "Legacy private title", "Unlabelled private answer");
    await sql`INSERT INTO library_properties(workspace_id,subject_type,subject_id,key,value_type,value) VALUES
      (${legacy.workspaceId},'document',${legacy.id},'opening:writing-variant','json',
        ${sql.json({ parentDocumentId: original.id, parentRevisionNumber: 1, workGroupId: original.id })})`;
    const legacyRelation = await createLegacyVariant(original.workspaceId, "Legacy relation title", "Second unlabelled private answer");
    await sql`INSERT INTO library_relations(workspace_id,from_type,from_id,to_type,to_id,relation_type) VALUES
      (${legacy.workspaceId},'document',${legacyRelation.id},'document',${original.id},'derived_from')`;
    await sql`DELETE FROM library_blocks WHERE id=ANY(${[historical, live, solution, nested, nestedKey]}::uuid[])`;
    for (const result of [await exportNote(cookie, workspace.currentDocumentId), await exportNote(cookie)]) {
      expect(result.markdown).toContain("Public opening paragraph");
      expect(result.markdown).toContain("Public closing paragraph");
      expect(JSON.stringify(result)).not.toMatch(/private answer|private solution|Legacy private title|Legacy relation title/iu);
    }
    for (const variant of [legacy, legacyRelation]) {
      const result = await exportNote(cookie, variant.id);
      expect(result.markdown).toContain("来源已删除或不可用");
      expect(result.manifest.blockIdentities).toEqual([]);
      expect(JSON.stringify(result)).not.toMatch(/private answer|Legacy private title|Legacy relation title/iu);
    }
  });

  it("withholds a legacy variant when the parent's only answer is nested, including after its live removal", async () => {
    const cookie = await user("legacy-nested-writer");
    const containerId = randomUUID(), childId = randomUUID();
    const parent = await create(cookie, "Parent writing draft", [
      { id: randomUUID(), type: "paragraph", content: { text: "Public parent paragraph" } },
      { id: containerId, type: "paragraph", content: {
        blockNoteContent: [{ id: childId.toUpperCase(), type: "paragraph", content: "Nested-only private answer" }],
      } },
    ]);
    await sql`INSERT INTO opening_note_provenance(document_id,workspace_id,context_source_refs)
      VALUES(${parent.id},${parent.workspaceId},${sql.json([{ answerKeyBlockIds: [childId] }])})`;
    const legacy = await createLegacyVariant(parent.workspaceId, "Legacy nested copy", "Copied nested-only private answer");
    await sql`INSERT INTO library_relations(workspace_id,from_type,from_id,to_type,to_id,relation_type) VALUES
      (${parent.workspaceId},'document',${legacy.id},'document',${parent.id},'derived_from')`;

    const live = await exportNote(cookie, legacy.id);
    await sql`DELETE FROM library_blocks WHERE workspace_id=${parent.workspaceId} AND document_id=${parent.id} AND id=${containerId}`;
    const historical = await exportNote(cookie, legacy.id);
    for (const result of [live, historical]) {
      expect(result.markdown).toContain("来源已删除或不可用");
      expect(result.manifest.blockIdentities).toEqual([]);
      expect(JSON.stringify(result)).not.toMatch(/Legacy nested copy|private answer/iu);
    }
  });

  it("withholds sealed PDF pages and chunks while exporting admitted citations", async () => {
    const cookie = await user("pdf-reader");
    const sourceId = randomUUID(), publicChunk = randomUUID(), sealedChunk = randomUUID(), sealedPageChunk = randomUUID();
    const document = await create(cookie, "PDF excerpts", [
      { id: randomUUID(), type: "paragraph", content: { text: "Admitted PDF excerpt", citedChunkIds: [publicChunk] } },
      { id: randomUUID(), type: "paragraph", content: { text: "Sealed chunk excerpt", citedChunkIds: [sealedChunk] } },
      { id: randomUUID(), type: "paragraph", content: { text: "Sealed page excerpt", sourceId, page: 9 } },
    ]);
    await addSource(sourceId, document.workspaceId, "PDF lesson");
    await sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text) VALUES
      (${publicChunk},${sourceId},1,3,'Public discussion.'),
      (${sealedPageChunk},${sourceId},1,9,'Unlabelled excerpt from a sealed page.'),
      (${sealedChunk},${sourceId},1,NULL,E'Answer:\nPrivate chunk body')`;
    await sql`INSERT INTO opening_pdf_parse_segments(workspace_id,source_id,source_version,parser_profile,page_start,page_end,state,error_code)
      VALUES(${document.workspaceId},${sourceId},1,'fixture/publication-failure-pending-9',9,9,'failed','timeout')`;
    const result = await exportNote(cookie, document.id);
    expect(result.markdown).toContain("Admitted PDF excerpt");
    expect(result.markdown).toContain("PDF lesson，第 3 页");
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/Sealed chunk excerpt|Sealed page excerpt|第 9 页/u);
  });

  it("withholds a saved page excerpt after same-version PDF publication seals it", async () => {
    const cookie = await user("reparse-reader");
    const sourceId = randomUUID(), publicChunk = randomUUID(), publicBlock = randomUUID();
    const document = await create(cookie, "Saved PDF excerpts", [
      { id: publicBlock, type: "paragraph", content: { text: "Exact public excerpt", citedChunkIds: [publicChunk] } },
      { id: randomUUID(), type: "paragraph", content: { text: "Private old page excerpt", sourceId, sourceVersion: 1, page: 3 } },
    ]);
    await addSource(sourceId, document.workspaceId, "Reparsed lesson");
    const chunk = { page: 3, text: "Public discussion.", imageObjectKey: null, slideLabel: null, startMs: null, endMs: null };
    await sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text)
      VALUES(${publicChunk},${sourceId},1,${chunk.page},${chunk.text})`;
    expect((await exportNote(cookie, document.id)).markdown).toContain("Private old page excerpt");

    const [owner] = await sql<{ owner_user_id: string }[]>`SELECT owner_user_id FROM workspaces WHERE id=${document.workspaceId}`;
    const scope = { workspaceId: document.workspaceId, ownerUserId: owner!.owner_user_id };
    const publisher = createOpeningSourceChunksRepository(sql);
    await publisher.replacePdfChunks(scope, {
      sourceId, sourceVersion: 1, preservePages: [],
      chunks: (async function* () { yield chunk; })(),
      publicationSeals: [{ page: chunk.page, text: "", imagePath: null, hadSealedContent: true }],
    });
    expect(await publisher.listChunksAtVersion(scope, sourceId, 1)).toEqual([
      expect.objectContaining({ id: publicChunk, page: 3 }),
    ]);
    const result = await exportNote(cookie, document.id);
    expect(result.markdown).toMatch(/Exact public excerpt\[\^\d+\]/u);
    expect(result.markdown.match(/^\[\^\d+\]: Reparsed lesson，第 3 页$/gmu)).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("Private old page excerpt");
    expect(result.manifest.blockIdentities.map((block) => block.blockId)).toEqual([publicBlock]);
  });

  it("checks first-publication and reserved-question sources before exporting teaching content", async () => {
    const cookie = await user("teacher");
    const teachingSource = randomUUID(), reservedSource = randomUUID(), chunk = randomUUID();
    const { workspaceId } = await create(cookie, "Independent note");
    const [workspace] = await sql<{ owner_user_id: string }[]>`SELECT owner_user_id FROM workspaces WHERE id=${workspaceId}`;
    const scope = { workspaceId, ownerUserId: workspace!.owner_user_id };
    await addSource(teachingSource, workspaceId, "First publication source");
    await addSource(reservedSource, workspaceId, "Reserved question source");
    await sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text)
      VALUES(${chunk},${teachingSource},1,3,'Public teaching source excerpt.')`;
    const content = createOpeningTeachingContentRepository(sql);
    const activity = await createOpeningTeachingActivitiesRepository(sql).create(scope, {
      clientKey: `activity-${randomUUID()}`, intentKind: "material", intentSummary: "Publish teaching lesson", sourceIds: [teachingSource], createIntent: {},
    });
    const blockId = randomUUID();
    const lesson = await content.createUnit(scope, {
      title: "First publication title", blocks: [{ id: blockId, type: "paragraph", content: { text: "First publication prose" } }],
    });
    await content.publishActivitySpec(scope, {
      activityId: activity.id, teachingUnitId: lesson.id, expectedVersion: 0,
      revisionNumber: lesson.currentRevisionNumber, expectedRevisionNumber: lesson.currentRevisionNumber,
      blockOrder: [{ blockId, role: "teach", blockType: "paragraph", position: 0 }],
      sourceRefs: [{ sourceId: teachingSource, chunkId: chunk, version: 1 }],
    });
    const reserved = await create(cookie, "Reserved question title", [
      { id: randomUUID(), type: "paragraph", content: { text: "Reserved question prose" } },
    ]);
    const reservedUnit = randomUUID(), reservedActivity = randomUUID();
    await sql`INSERT INTO opening_teaching_activities(id,workspace_id,owner_user_id,status,intent_kind,intent_summary,source_ids,client_key,create_intent)
      VALUES(${reservedActivity},${workspaceId},${scope.ownerUserId},'active','question','Reserved question',${[reservedSource]}::uuid[],${randomUUID()},'{}')`;
    await sql`INSERT INTO opening_teaching_units(id,workspace_id,owner_user_id,title,document_id,current_revision_number)
      VALUES(${reservedUnit},${workspaceId},${scope.ownerUserId},'Reserved question',${reserved.id},1)`;
    await sql`INSERT INTO opening_teaching_activity_specs(id,workspace_id,owner_user_id,activity_id,teaching_unit_id,document_id,revision_number,version)
      VALUES(${randomUUID()},${workspaceId},${scope.ownerUserId},${reservedActivity},${reservedUnit},${reserved.id},1,1)`;

    const publicExport = await exportNote(cookie);
    expect(publicExport.markdown).toMatch(/First publication source，第 3 页/u);
    expect(publicExport.markdown).toContain("First publication prose");
    expect(publicExport.markdown).toContain("Reserved question source");
    expect(publicExport.markdown).toContain("Reserved question prose");

    await sql`INSERT INTO opening_pdf_parse_segments(workspace_id,source_id,source_version,parser_profile,page_start,page_end,state,error_code)
      VALUES(${workspaceId},${teachingSource},1,'fixture/publication-failure-pending-3',3,3,'failed','timeout')`;
    await sql`DELETE FROM opening_sources WHERE id=${reservedSource}`;
    for (const result of [await exportNote(cookie), await exportNote(cookie, lesson.documentId), await exportNote(cookie, reserved.id)]) {
      expect(result.markdown).toContain("来源已删除或不可用");
      expect(JSON.stringify(result)).not.toMatch(/(?:First publication|Reserved question) (?:source|prose|title)/u);
    }
  });

  it("withholds private course-exam titles and bodies across persisted lineage markers", async () => {
    const cookie = await user("exam-owner");
    const { workspaceId } = await create(cookie, "Public note");
    const [workspace] = await sql<{ owner_user_id: string }[]>`SELECT owner_user_id FROM workspaces WHERE id=${workspaceId}`;
    const owner = workspace!.owner_user_id;
    const courseId = randomUUID(), requestId = randomUUID();
    await sql`INSERT INTO courses(id,workspace_id,title,slug) VALUES(${courseId},${workspaceId},'Exam course','exam-course')`;
    const config = { extras: { kind: "course_exam" } };
    const requests: Array<{ id?: string; activityId?: string }> = [{ id: requestId }];
    for (const kind of ["unit", "spec", "activity", "sprint", "request"]) {
      const exam = await create(cookie, `Private exam title ${kind}`, [
        { id: randomUUID(), type: "paragraph", content: { text: `Private exam prose ${kind}` } },
      ]);
      const examUnit = randomUUID(), examActivity = randomUUID();
      await sql`INSERT INTO opening_teaching_units(id,workspace_id,owner_user_id,title,document_id,current_revision_number,generation_config)
        VALUES(${examUnit},${workspaceId},${owner},'Exam',${exam.id},1,
          ${sql.json(kind === "unit" ? config : kind === "request" ? { extras: { requestId } } : {})})`;
      if (kind === "unit" || kind === "request") continue;
      await sql`INSERT INTO opening_teaching_activities(id,workspace_id,owner_user_id,course_id,status,intent_kind,intent_summary,client_key,create_intent)
        VALUES(${examActivity},${workspaceId},${owner},${courseId},'active','question','Exam',${randomUUID()},
          ${sql.json(kind === "activity" ? { kind: "course_exam" } : {})})`;
      await sql`INSERT INTO opening_teaching_activity_specs(id,workspace_id,owner_user_id,activity_id,teaching_unit_id,document_id,revision_number,version,generation_config)
        VALUES(${randomUUID()},${workspaceId},${owner},${examActivity},${examUnit},${exam.id},1,1,${sql.json(kind === "spec" ? config : {})})`;
      if (kind === "sprint") requests.push({ activityId: examActivity });
    }
    await sql`INSERT INTO opening_exam_sprints(id,workspace_id,owner_user_id,course_id,pack_snapshot,state)
      VALUES(${randomUUID()},${workspaceId},${owner},${courseId},${sql.json({ requests })},'{}')`;
    const result = await exportNote(cookie);
    expect(result.markdown).toContain("Public note");
    expect(JSON.stringify(result)).not.toMatch(/Private exam (?:title|prose)/u);
  });
});
