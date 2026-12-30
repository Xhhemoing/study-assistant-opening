import { validConversationId } from "../assistant/conversation-links";
import { createBlockId, type LocalDraftBlock } from "./local-draft";

export const INSERT_SNIPPET_QUERY_PARAM = "insertSnippet";
export const INSERT_SNIPPET_STORAGE_PREFIX = "opening:insert-snippet:";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type InsertSnippetPayload = { documentId: string; text: string; namespace: string; conversationId?: string };
export type PendingSnippetLoad =
  | { status: "none" }
  | { status: "ready"; snippetId: string; storageKey: string; payload: InsertSnippetPayload }
  | {
    status: "error";
    snippetId: string;
    reason: "invalid-id" | "missing" | "malformed" | "namespace-mismatch" | "document-mismatch" | "empty-text" | "no-session" | "storage-unavailable";
    message: string;
  };

export const isSnippetUuid = (value: string) => UUID_RE.test(value);
export const createInsertSnippetStorageKey = (snippetId: string) => `${INSERT_SNIPPET_STORAGE_PREFIX}${snippetId}`;

export function readInsertSnippetIdFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get(INSERT_SNIPPET_QUERY_PARAM)?.trim();
  return value ? value : null;
}

export function parseInsertSnippetPayload(raw: string | null): InsertSnippetPayload | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const r = parsed as Record<string, unknown>;
    if (typeof r.documentId !== "string" || typeof r.text !== "string" || typeof r.namespace !== "string") return null;
    return { documentId: r.documentId, text: r.text, namespace: r.namespace,
      ...(typeof r.conversationId === "string" && validConversationId(r.conversationId) ? { conversationId: r.conversationId } : {}) };
  } catch { return null; }
}

export function loadPendingSnippet(input: {
  search: string;
  documentId: string;
  currentNamespace: string | null;
  storage?: Pick<Storage, "getItem"> | null;
}): PendingSnippetLoad {
  const snippetId = readInsertSnippetIdFromSearch(input.search);
  if (!snippetId) return { status: "none" };
  const err = (reason: Extract<PendingSnippetLoad, { status: "error" }>["reason"], message: string): PendingSnippetLoad =>
    ({ status: "error", snippetId, reason, message });
  if (!isSnippetUuid(snippetId)) return err("invalid-id", "待插入片段编号无效，原笔记和暂存内容未改动。");
  if (!input.currentNamespace) return err("no-session", "尚未确认当前登录会话，已保留待插入片段，请刷新或登录后重试。");

  const storageKey = createInsertSnippetStorageKey(snippetId);
  let raw: string | null;
  try { raw = (input.storage ?? window.sessionStorage).getItem(storageKey); } catch { return err("storage-unavailable", "当前无法读取浏览器暂存区，请恢复存储后重试。"); }
  if (raw === null) return err("missing", "未找到对应的待插入片段，可能已被取消或跨标签页失效。");
  const payload = parseInsertSnippetPayload(raw);
  if (!payload) return err("malformed", "无法读取这段文字，笔记保持原样。");
  if (payload.namespace !== input.currentNamespace) return err("namespace-mismatch", "待插入片段不属于当前账号会话，已拦截且保留原记录。");
  if (payload.documentId !== input.documentId) return err("document-mismatch", "待插入片段对应的不是当前这篇笔记，已拦截且保留原记录。");
  if (!payload.text.trim()) return err("empty-text", "这段文字是空的，笔记保持原样。");
  return { status: "ready", snippetId, storageKey, payload };
}

export function planSnippetInsertion(
  liveBlocks: LocalDraftBlock[],
  targetBlockId: string | null,
  rawText: string,
  newBlockId: string = createBlockId(),
) {
  const newBlock: LocalDraftBlock = { id: newBlockId, type: "paragraph", content: rawText };
  const anchorIndex = targetBlockId ? liveBlocks.findIndex((block) => block.id === targetBlockId) : -1;
  if (anchorIndex >= 0) {
    const blocks = [...liveBlocks];
    blocks.splice(anchorIndex + 1, 0, newBlock);
    return { blocks, insertedBlockId: newBlockId, anchorBlockId: liveBlocks[anchorIndex]!.id, placement: "after" as const };
  }
  return {
    blocks: [...liveBlocks, newBlock],
    insertedBlockId: newBlockId,
    anchorBlockId: liveBlocks.length > 0 ? liveBlocks[liveBlocks.length - 1]!.id : null,
    placement: "append" as const,
  };
}

/** Only call after verified insertion or explicit user cancel. */
export function removeInsertSnippet(storageKey: string, storage?: Pick<Storage, "removeItem"> | null): void {
  const target = storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
  try { target?.removeItem(storageKey); } catch { /* Already persisted or explicitly cancelled. */ }
}

export function clearInsertSnippetQueryParam(urlHref: string): string {
  const url = new URL(urlHref, "http://localhost");
  url.searchParams.delete(INSERT_SNIPPET_QUERY_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}
