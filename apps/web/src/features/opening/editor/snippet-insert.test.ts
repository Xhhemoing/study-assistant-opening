import { describe, expect, it } from "vitest";
import { clearInsertSnippetQueryParam, createInsertSnippetStorageKey, loadPendingSnippet, planSnippetInsertion, removeInsertSnippet } from "./snippet-insert";

const UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const DOC_A = "11111111-1111-4111-8111-111111111111";
const DOC_B = "22222222-2222-4222-8222-222222222222";
const NS_A = JSON.stringify(["user-a", "ws-a"]);
const NS_B = JSON.stringify(["user-b", "ws-b"]);

const memoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial));
  return { getItem: (k: string) => map.get(k) ?? null, removeItem: (k: string) => { map.delete(k); }, has: (k: string) => map.has(k) };
};

describe("snippet-insert", () => {
  it("loads a valid snippet when UUID, namespace, and documentId match", () => {
    const key = createInsertSnippetStorageKey(UUID);
    const storage = memoryStorage({ [key]: JSON.stringify({ documentId: DOC_A, text: "定理证明关键步骤", namespace: NS_A }) });
    expect(loadPendingSnippet({ search: `?insertSnippet=${UUID}`, documentId: DOC_A, currentNamespace: NS_A, storage })).toEqual({
      status: "ready", snippetId: UUID, storageKey: key, payload: { documentId: DOC_A, text: "定理证明关键步骤", namespace: NS_A },
    });
  });

  it("rejects mismatch or invalid payloads without removing stored data", () => {
    const key = createInsertSnippetStorageKey(UUID);
    const storage = memoryStorage({ [key]: JSON.stringify({ documentId: DOC_A, text: "选段", namespace: NS_A }) });
    expect(loadPendingSnippet({ search: "?insertSnippet=bad", documentId: DOC_A, currentNamespace: NS_A, storage }).status).toBe("error");
    expect(loadPendingSnippet({ search: `?insertSnippet=${UUID}`, documentId: DOC_B, currentNamespace: NS_A, storage })).toMatchObject({ status: "error", reason: "document-mismatch" });
    expect(loadPendingSnippet({ search: `?insertSnippet=${UUID}`, documentId: DOC_A, currentNamespace: NS_B, storage })).toMatchObject({ status: "error", reason: "namespace-mismatch" });
    expect(loadPendingSnippet({ search: `?insertSnippet=${UUID}`, documentId: DOC_A, currentNamespace: null, storage })).toMatchObject({ status: "error", reason: "no-session" });
    expect(storage.has(key)).toBe(true);
    removeInsertSnippet(key, storage);
    expect(storage.has(key)).toBe(false);
  });

  it("inserts non-destructively after selected block and strips only insertSnippet", () => {
    const plan = planSnippetInsertion([{ id: "b1", type: "paragraph", content: "原文" }, { id: "b2", type: "paragraph", content: "并发新增" }], "b1", "新选段", "new-1");
    expect(plan.blocks.map((b) => b.id)).toEqual(["b1", "new-1", "b2"]);
    expect(clearInsertSnippetQueryParam(`/opening/library/${DOC_A}?foo=1&insertSnippet=${UUID}#top`)).toBe(`/opening/library/${DOC_A}?foo=1#top`);
  });
});
