// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DELETE, GET, POST } from "../../../app/api/opening/snippets/route";
import { clearSessionExpiry, createSessionFetch, subscribeToSessionExpiry } from "../../auth/session-expiry";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { createOpeningApi } from "../client/api";
import { libraryNotePath } from "../editor/library-paths";
import { MessageList } from "./message-list";
import { undoSavedSnippet } from "./save-snippet";
import { saveSnippetWithReceipt, undoSnippetWithReceipt } from "./snippet-save-receipt";

const server = vi.hoisted(() => ({
  principal: { userId: "explore-owner", workspaceId: "explore-workspace" },
  list: vi.fn(),
  save: vi.fn(),
  undo: vi.fn(),
}));
vi.mock("../runtime", () => ({
  requireOpeningScope: async () => ({ principal: server.principal }),
}));
vi.mock("../snippets/snippet-service", () => ({
  createOpeningSnippetService: () => ({ list: server.list, save: server.save, undo: server.undo }),
}));

it("finds a five-day-old excerpt at the top of a fresh exploration and refreshes after save and undo", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const clearIdentity = publishVerifiedSessionIdentity({ id: "explore-owner", workspaceId: "explore-workspace" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const oldId = crypto.randomUUID(), newId = crypto.randomUUID(), conversationId = crypto.randomUUID();
  const oldDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
  const oldItem = { documentId: oldId, title: "五天前的摘录", lifecycle: "scratch", createdAt: oldDate, updatedAt: oldDate, conversationId };
  const legacyItem = { ...oldItem, documentId: crypto.randomUUID(), title: "发布前保存的摘录", conversationId: null };
  const newItem = { ...oldItem, documentId: newId, title: "临时对话摘录", conversationId: null };
  const fetch = vi.fn()
    .mockImplementationOnce(async () => Response.json([oldItem, legacyItem]))
    .mockImplementationOnce(async () => Response.json([{ ...newItem, preview: "旧服务返回的正文" }, oldItem, legacyItem]))
    .mockImplementationOnce(async () => Response.json([oldItem, legacyItem]));
  vi.stubGlobal("fetch", fetch);
  try {
    await act(async () => root.render(<MessageList messages={[]} artifactsEnabled={false} proseEnabled={false} />));
    expect(host.querySelector("details summary")?.textContent).toContain("最近保存的探索摘录");
    expect(host.querySelector("details")?.open).toBe(true);
    expect(host.textContent).toContain(oldItem.title);
    expect(host.querySelector(`a[href="/opening/agent?conversation=${conversationId}"]`)?.textContent).toBe("回到原对话");
    expect(host.querySelector(`a[href="${libraryNotePath("/opening/library", oldId)}"]`)?.textContent).toBe("打开笔记");
    const legacyRow = Array.from(host.querySelectorAll("li")).find(row => row.textContent?.includes(legacyItem.title));
    expect(Array.from(legacyRow?.querySelectorAll("a") ?? []).map(link => [link.textContent, link.getAttribute("href")]))
      .toEqual([["打开笔记", libraryNotePath("/opening/library", legacyItem.documentId)]]);
    const identity = crypto.randomUUID();
    await act(async () => { await saveSnippetWithReceipt(identity, { title: newItem.title, text: "选中的段落", provenanceId: crypto.randomUUID() }, async () => ({ documentId: newId })); });
    expect(host.textContent).toContain(newItem.title);
    expect(host.textContent).not.toContain("旧服务返回的正文");
    expect(host.querySelectorAll('a[href*="/opening/agent?conversation="]')).toHaveLength(1);
    await act(async () => { await undoSnippetWithReceipt(identity, newId, async () => ({ kind: "undone" })); });
    expect(host.textContent).not.toContain(newItem.title);
    expect(fetch).toHaveBeenCalledTimes(3);
    await act(async () => root.render(<MessageList messages={[]} studyMode />));
    expect(host.textContent).not.toContain("最近保存的探索摘录");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    clearIdentity();
    vi.unstubAllGlobals();
  }
});

it("rejects stale-tab list, save, and undo requests after the shared cookie changes account", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearSessionExpiry();
  const owner = { id: "explore-owner", workspaceId: "explore-workspace" };
  const clearIdentity = publishVerifiedSessionIdentity(owner);
  const onExpire = vi.fn();
  const unsubscribe = subscribeToSessionExpiry(onExpire);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const documentId = crypto.randomUUID();
  const date = new Date().toISOString();
  const item = { documentId, title: "原账户摘录", updatedAt: date, conversationId: null };
  server.principal = { userId: owner.id, workspaceId: owner.workspaceId };
  server.list.mockResolvedValueOnce([item]).mockResolvedValue([{ ...item, title: "另一账户的标题" }]);
  server.save.mockResolvedValue({ documentId });
  server.undo.mockResolvedValue({ documentId, status: "discarded" });
  const handlers = { GET, POST, DELETE };
  const transport = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(new URL(String(path), window.location.href), init);
    return handlers[request.method as keyof typeof handlers](request);
  });
  vi.stubGlobal("fetch", createSessionFetch(transport));
  try {
    await act(async () => root.render(<MessageList messages={[]} artifactsEnabled={false} proseEnabled={false} />));
    expect(host.textContent).toContain(item.title);
    server.principal = { userId: "other-owner", workspaceId: "other-workspace" };
    const input = { title: "本地稿件", text: "本地正文", provenanceId: crypto.randomUUID() };
    await act(async () => {
      await saveSnippetWithReceipt(crypto.randomUUID(), input, async () => ({ documentId }));
    });
    expect(host.textContent).toContain("暂时无法读取摘录");
    expect(host.textContent).not.toContain("另一账户的标题");
    expect(server.list).toHaveBeenCalledTimes(1);
    expect(onExpire).toHaveBeenCalledOnce();

    clearSessionExpiry();
    await expect(createOpeningApi().createSnippet(input)).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(server.save).not.toHaveBeenCalled();

    clearSessionExpiry();
    await expect(undoSavedSnippet(documentId)).resolves.toMatchObject({ kind: "failed" });
    expect(server.undo).not.toHaveBeenCalled();
    expect(transport.mock.calls.map(([, init]) => new Headers(init?.headers).get("x-opening-session-namespace")))
      .toEqual(Array(4).fill("explore-owner:explore-workspace"));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    unsubscribe();
    clearIdentity();
    clearSessionExpiry();
    vi.unstubAllGlobals();
  }
});
