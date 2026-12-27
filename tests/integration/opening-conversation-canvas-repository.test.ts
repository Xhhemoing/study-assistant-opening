import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createOpeningConversationRepository, hashSessionToken } from "@aistudy/database";
import { createOpeningFixture } from "./opening-fixture";
import { createSessionJwt } from "../../apps/web/src/lib/session";
import { createAuthRuntime } from "../../apps/web/src/features/auth/service";
import { setAuthRuntimeForTests } from "../../apps/web/src/server/runtime";
import { GET, PUT } from "../../apps/web/src/app/api/opening/conversations/[id]/canvas/route";
import { publishVerifiedSessionIdentity } from "../../apps/web/src/features/auth/session-identity";
import { connectCanvas, type CanvasView } from "../../apps/web/src/features/opening/assistant/canvas-sync";

it("round trips ink and redo across sessions, preserves offline conflicts and fences other workspaces", async () => {
  const f = await createOpeningFixture();
  const { sql, scope: { ownerUserId: id, workspaceId } } = f;
  const secret = process.env.AUTH_SECRET ?? "opening-fixture-secret-opening-fixture-secret";
  const runtime = createAuthRuntime({ databaseUrl: process.env.OPENING_TEST_DATABASE_URL!, authSecret: secret,
    authCookieName: "aistudy_session", sessionCookieSecure: false, sessionTtlSeconds: 3600 });
  setAuthRuntimeForTests(runtime);
  try {
    const sid = randomUUID();
    const token = await createSessionJwt({ sub: id, workspaceId, sid }, secret, 3600);
    await sql`INSERT INTO sessions (id, user_id, token_hash, expires_at)
      VALUES (${sid}, ${id}, ${hashSessionToken(token)}, now() + interval '1 hour')`;
    const conversations = createOpeningConversationRepository(sql);
    const { id: board } = await conversations.create(f.scope, { title: "自由画布", courseId: null });
    const other = await conversations.create(f.otherScope, { title: "其他用户", courseId: null });
    const route = (key: string, cookie: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set("cookie", cookie);
      return (init.method === "PUT" ? PUT : GET)(new Request("http://localhost/api/opening/conversations/" + key + "/canvas",
        { ...init, headers }), { params: Promise.resolve({ id: key }) });
    };
    const headers = { "x-opening-session-namespace": id + ":" + workspaceId };
    const put = (body: unknown) => ({ method: "PUT", headers, body: JSON.stringify(body) });
    const ink = { version: 1 as const, note: "特征值 −1", topic: "A² = I", count: 1, strokes: ["M2 4l0.1 0L6 8", "M4 5l0.1 0L7 8"] };
    expect((await route(board, "", { headers })).status).toBe(401);
    expect((await route(board, f.cookie, put({ revision: 0, sheet: { ...ink, count: 3 } }))).status).toBe(400);
    expect((await route(board, f.cookie, put({ revision: 0, sheet: { ...ink, strokes: ["<svg>"] } }))).status).toBe(400);
    expect((await route(board, f.cookie, put("a".repeat(2097152)))).status).toBe(413);
    expect((await route(other.id, f.cookie, { headers })).status).toBe(404);
    expect((await route(other.id, f.cookie, put({ revision: 0, sheet: ink }))).status).toBe(404);
    expect((await route(board, f.cookie)).status).toBe(401);
    const a = new Map<string, string>(), b = new Map<string, string>();
    let online = true;
    let view!: CanvasView;
    function open(disk: typeof a) {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => disk.set(k, v) });
      publishVerifiedSessionIdentity({ id, workspaceId });
      vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
        if (!online) throw new Error("offline");
        return route(url.split("/").at(-2)!, disk === a ? f.cookie : "aistudy_session=" + token, init);
      });
      return connectCanvas(board, next => { view = next; });
    }
    let session = open(a);
    session.change(ink);
    await session.sync();
    expect(view.status).toContain("已同步");
    session.dispose();
    session = open(b);
    await session.sync();
    expect(view.value).toEqual(ink);
    online = false;
    session.change({ ...ink, note: "B 离线" });
    await session.sync();
    expect(view.retry).toBe(true);
    session.dispose();
    online = true;
    session = open(a);
    session.change({ ...ink, note: "A 新版" });
    await session.sync();
    session.dispose();
    session = open(b);
    await session.sync();
    expect(view.conflict?.sheet?.note).toBe("A 新版");
    expect(view.value.note).toBe("B 离线");
    session.resolve(true);
    expect(view.value.note).toBe("A 新版");
    session.change({ ...ink, count: 2 });
    session.dispose();
    session = open(b);
    await session.sync();
    session.dispose();
    const read = await route(board, f.cookie, { headers });
    expect(read.headers.get("cache-control")).toBe("no-store");
    expect(await read.json()).toEqual({ revision: 3, sheet: { ...ink, count: 2 } });
    expect((await route(board, f.cookie, put({ revision: 0, sheet: ink }))).status).toBe(409);
    expect(await conversations.listTurns(f.scope, board)).toHaveLength(0);
    await sql`DELETE FROM opening_conversations WHERE id=${board}`;
    expect(await sql`SELECT 1 FROM opening_conversation_canvases WHERE conversation_id=${board}`).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
    setAuthRuntimeForTests(null);
    await runtime.close();
    await f.close();
  }
}, 30000);
