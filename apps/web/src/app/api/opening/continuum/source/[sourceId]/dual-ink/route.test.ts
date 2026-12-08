import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../../../../features/auth/service";
import { CONTINUUM_DUAL_INK_META_KEY } from "../../../../../../../features/opening/continuum/media-types";
import { PATCH, POST } from "./route";

const requireScope = vi.hoisted(() => vi.fn());
vi.mock("../../../../../../../features/opening/runtime", () => ({
  requireOpeningScope: requireScope,
}));

const sourceId = "11111111-1111-4111-8111-111111111111";
const url = `http://localhost/api/opening/continuum/source/${sourceId}/dual-ink`;
const context = { params: Promise.resolve({ sourceId }) };

let owned = true;

beforeEach(() => {
  owned = true;
  const docs = new Map<string, { id: string; title: string; lifecycle: string }>();
  const blocks = new Map<
    string,
    Array<{ id: string; type: string; position: number; content: unknown }>
  >();
  const metaProps = new Map<string, unknown>();

  const sql = Object.assign(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?");
      if (query.includes("FROM opening_sources s") && query.includes("JOIN workspaces w")) {
        if (!owned || values[0] !== sourceId) return [];
        return [
          {
            id: sourceId,
            workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            name: "OS-Recording.webm",
            mime: "audio/webm",
            bytes: 8192,
            version: 1,
            upload_state: "uploaded",
            parse_state: "ready",
            processing_policy: "regional_cloud",
            updated_at: "2026-12-07T04:00:00.000Z",
          },
        ];
      }
      if (query.includes("FROM opening_source_chunks")) {
        return [
          {
            id: "33333333-3333-4333-8333-333333333333",
            page: 1,
            slide_label: null,
            start_ms: 5_000,
            end_ms: 24_000,
            text: "缺页中断发生时内核会挂起当前进程并调入物理页框。",
            image_object_key: null,
          },
        ];
      }
      if (query.includes("INSERT INTO library_documents")) {
        const docId = String(values[0]);
        docs.set(docId, {
          id: docId,
          title: String(values[2]),
          lifecycle: String(values[3]),
        });
        blocks.set(docId, []);
        return [];
      }
      if (query.includes("INSERT INTO library_blocks")) {
        const blockId = String(values[0]);
        const docId = String(values[2]);
        blocks.get(docId)!.push({
          id: blockId,
          type: String(values[3]),
          position: Number(values[4]),
          content: values[5],
        });
        return [];
      }
      if (query.includes("INSERT INTO library_revisions")) {
        return [];
      }
      if (query.includes("INSERT INTO library_properties")) {
        expect(query).toContain("'document'");
        const docId = String(values[1]);
        const key = String(values[2]);
        expect(key).toBe(CONTINUUM_DUAL_INK_META_KEY);
        metaProps.set(docId, values[3]);
        return [];
      }
      if (query.includes("FROM library_documents d") && query.includes("FOR NO KEY UPDATE OF d")) {
        const docId = String(values[1]);
        const reqSourceId = String(values[3]);
        const meta = metaProps.get(docId) as { sourceId?: string } | undefined;
        return docs.has(docId) && meta?.sourceId === reqSourceId ? [{ id: docId }] : [];
      }
      if (query.includes("FROM library_blocks") && query.includes("FOR UPDATE")) {
        const docId = String(values[1]);
        const blockId = String(values[2]);
        const hit = (blocks.get(docId) ?? []).find((b) => b.id === blockId);
        return hit ? [hit] : [];
      }
      if (query.includes("UPDATE library_blocks")) {
        const nextContent = values[0];
        const docId = String(values[3]);
        const blockId = String(values[4]);
        const hit = (blocks.get(docId) ?? []).find((b) => b.id === blockId);
        if (hit) hit.content = nextContent;
        return [];
      }
      if (query.includes("UPDATE library_documents")) {
        return [];
      }
      return [];
    },
    {
      begin: (fn: (tx: unknown) => Promise<unknown>) => fn(sql),
      json: (val: unknown) => val,
    },
  );

  requireScope.mockReset().mockResolvedValue({
    scope: {
      workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ownerUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    },
    sql,
  });
});

describe("/api/opening/continuum/source/[sourceId]/dual-ink", () => {
  it("merges classroom stamps via POST preserving verbatim humanInk and toggles aiAdopted via PATCH", async () => {
    const rawHumanJotting = "  [疑问] 缺页中断 vs 一般外设中断返回指令有何不同？？ ";
    const postRes = await POST(
      new Request(url, {
        method: "POST",
        body: JSON.stringify({
          recordingId: "rec-os-1",
          title: "操作系统缺页中断随堂记",
          stamps: [
            {
              stampId: "stamp-1",
              anchorMs: 10_000,
              kind: "doubt",
              humanText: rawHumanJotting,
            },
          ],
        }),
      }),
      context,
    );

    expect(postRes.status).toBe(200);
    expect(postRes.headers.get("Cache-Control")).toBe("no-store");
    const created = await postRes.json();
    expect(created.blocks).toHaveLength(1);
    expect(created.blocks[0].content).toMatchObject({
      sourceId,
      stampKind: "doubt",
      humanInk: rawHumanJotting,
      aiInk: "缺页中断发生时内核会挂起当前进程并调入物理页框。",
      aiAdopted: false,
    });

    const patchRes = await PATCH(
      new Request(url, {
        method: "PATCH",
        body: JSON.stringify({
          documentId: created.id,
          blockId: created.blocks[0].id,
          aiAdopted: true,
        }),
      }),
      context,
    );
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get("Cache-Control")).toBe("no-store");
    const adopted = await patchRes.json();
    expect(adopted.block.content.aiAdopted).toBe(true);
    expect(adopted.block.content.humanInk).toBe(rawHumanJotting);
  });

  it("maps invalid payloads to 400, foreign sources to 404, and unauthenticated requests to 401", async () => {
    const invalid = await PATCH(
      new Request(url, { method: "PATCH", body: JSON.stringify({ aiAdopted: true }) }),
      context,
    );
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("Cache-Control")).toBe("no-store");

    owned = false;
    const foreign = await POST(
      new Request(url, { method: "POST", body: JSON.stringify({ stamps: [] }) }),
      context,
    );
    expect(foreign.status).toBe(404);

    requireScope.mockRejectedValue(new ApiError("UNAUTHENTICATED", "请先登录", 401));
    const unauth = await POST(
      new Request(url, { method: "POST", body: JSON.stringify({ stamps: [] }) }),
      context,
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("Cache-Control")).toBe("no-store");
  });
});
