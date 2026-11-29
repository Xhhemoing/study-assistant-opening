// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { publishVerifiedSessionIdentity } from "../../auth/session-identity";
import { libraryNotePath } from "../editor/library-paths";
import { MessageList } from "./message-list";
import { saveSnippetWithReceipt, undoSnippetWithReceipt } from "./snippet-save-receipt";

it("finds a five-day-old excerpt at the top of a fresh exploration and refreshes after save and undo", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const clearIdentity = publishVerifiedSessionIdentity({ id: "explore-owner", workspaceId: "explore-workspace" });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const oldId = crypto.randomUUID(), newId = crypto.randomUUID(), conversationId = crypto.randomUUID();
  const oldDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
  const oldItem = { documentId: oldId, title: "五天前的摘录", lifecycle: "scratch", createdAt: oldDate, updatedAt: oldDate, conversationId };
  const newItem = { ...oldItem, documentId: newId, title: "临时对话摘录", conversationId: null };
  const fetch = vi.fn()
    .mockImplementationOnce(async () => Response.json([oldItem]))
    .mockImplementationOnce(async () => Response.json([{ ...newItem, preview: "旧服务返回的正文" }, oldItem]))
    .mockImplementationOnce(async () => Response.json([oldItem]));
  vi.stubGlobal("fetch", fetch);
  try {
    await act(async () => root.render(<MessageList messages={[]} artifactsEnabled={false} proseEnabled={false} />));
    expect(host.querySelector("details summary")?.textContent).toContain("最近保存的探索摘录");
    expect(host.querySelector("details")?.open).toBe(true);
    expect(host.textContent).toContain(oldItem.title);
    expect(host.querySelector(`a[href="/opening/agent?conversation=${conversationId}"]`)?.textContent).toBe("回到原对话");
    expect(host.querySelector(`a[href="${libraryNotePath("/opening/library", oldId)}"]`)?.textContent).toBe("打开笔记");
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
