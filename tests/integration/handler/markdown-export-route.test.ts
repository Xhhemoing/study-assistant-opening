import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, createSqlClient } from "@aistudy/database";
import { POST as register } from "../../../apps/web/src/app/api/auth/register/route";
import { POST as createDocument } from "../../../apps/web/src/app/api/documents/route";
import { GET as listRevisions } from "../../../apps/web/src/app/api/documents/[id]/revisions/route";
import { POST as exportMarkdown } from "../../../apps/web/src/app/api/exports/markdown/route";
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
      }),
    );
    const token = response.headers.get("set-cookie")!.match(/aistudy_session=([^;]+)/)![1];
    return `${cookieName}=${token}`;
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
    const create = async (session: string, title: string, blocks: unknown[] = [{
      id: randomUUID(), type: "paragraph", content: { text: "独立正文" },
    }]) => {
      const response = await createDocument(request("/api/documents", "POST", session, { title, blocks }));
      expect(response.status).toBe(201);
      return (await response.json() as { document: { id: string; workspaceId: string } }).document;
    };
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
    for (const [id, workspace, name] of [
      [visibleSource, host.workspaceId, "高数讲义"],
      [withdrawnSource, host.workspaceId, "withdrawn-original.pdf"],
      [foreignSource, foreign.workspaceId, "foreign-original.pdf"],
    ] as const) {
      await sql`INSERT INTO opening_sources(id,workspace_id,name,mime,bytes,sha256,version,upload_state,parse_state)
        VALUES(${id},${workspace},${name},'application/pdf',1,${"a".repeat(64)},1,'uploaded','ready')`;
    }
    await sql`INSERT INTO opening_source_chunks(id,source_id,source_version,page,text,image_object_key)
      VALUES(${chunk},${visibleSource},1,11,'不复制原文','private/chunk-object')`;
    await sql`INSERT INTO opening_privacy_exclusions(workspace_id,source_id) VALUES(${host.workspaceId},${withdrawnSource})`;
    await sql`INSERT INTO opening_note_provenance(document_id,workspace_id,context_source_refs) VALUES
      (${host.id},${host.workspaceId},${sql.json([{ sourceId: visibleSource, sourceVersion: 1 }])}),
      (${derived.id},${host.workspaceId},${sql.json([{ sourceId: withdrawnSource, sourceVersion: 1 }])})`;
    await sql`INSERT INTO library_properties(workspace_id,subject_type,subject_id,key,value_type,value) VALUES
      (${host.workspaceId},'document',${host.id},'opening:snippet-direct-turn','string',${sql.json("internal")}),
      (${derived.workspaceId},'document',${derived.id},'tags','json',${sql.json(["撤回标签"])})`;
    await sql`UPDATE library_documents SET deleted_at=now() WHERE id=${softDeleted.id}`;
    await sql`INSERT INTO library_relations(workspace_id,from_type,from_id,to_type,to_id,relation_type) VALUES
      (${host.workspaceId},'document',${host.id},'document',${related.id},'references'),
      (${host.workspaceId},'document',${relay.id},'document',${derived.id},'derived_from'),
      (${host.workspaceId},'document',${related.id},'document',${softDeleted.id},'related')`;

    const response = await exportMarkdown(request("/api/exports/markdown", "POST", cookie));
    expect(response.status).toBe(200);
    const result = await response.json() as import("@aistudy/contracts").MarkdownExportResponse;
    expect(result.markdown).toContain("保留正文[^");
    expect(result.markdown).toMatch(/\[\^\d+\]: 高数讲义，第 11 页/u);
    expect(result.markdown).toContain("引用笔记《辅助讲义笔记》");
    expect(result.markdown).toContain("来源已删除或不可用");
    expect(JSON.stringify(result)).not.toMatch(/撤回摘录|withdrawn-original|foreign-original|跨区摘录|跨区文档|private\/|整篇受撤回|撤回正文标题|撤回标签|不复制原文|间接撤回|已删除原件标题/u);
    expect(result.manifest.attachments).toEqual([]);
    expect(result.manifest.sourceFiles).toEqual([]);
    expect(result.manifest.blockIdentities.map((block) => block.blockId).sort()).toEqual([publicBlock, relatedBlock].sort());
    expect(result.lossReport.losses.map(({ documentId, code }) => ({ documentId, code }))).toEqual(expect.arrayContaining([
      { documentId: related.id, code: "relations" },
      { documentId: relay.id, code: "relations" },
    ]));
    expect(result.lossReport.losses).toHaveLength(2);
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
});
