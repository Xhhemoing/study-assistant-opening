import { z } from "zod";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { snippetCreateInputSchema, type SnippetCreateInput, type SnippetCreateResponse } from "@aistudy/contracts";
import { createSnippetSaveAttempt, type SnippetSaveResult, type SnippetUndoResult } from "./save-snippet";

const schema = z.discriminatedUnion("status", [
  z.object({ status: z.enum(["pending", "unknown"]), input: snippetCreateInputSchema }).strict(),
  z.object({ status: z.literal("saved"), input: snippetCreateInputSchema, documentId: z.string().uuid(), undoUntilMs: z.number().int().positive().optional() }).strict(),
  z.object({ status: z.enum(["undo-pending", "undo-unknown"]), input: snippetCreateInputSchema, documentId: z.string().uuid() }).strict(),
]);
export type SnippetSaveReceipt = z.infer<typeof schema>;
const undoWindowMs = 5_000;
const memory = new Map<string, SnippetSaveReceipt>();
const flights = new Map<string, Promise<SnippetSaveResult>>();
const listeners = new Map<string, Set<() => void>>();
const changeListeners = new EventTarget();
const requireNamespace = () => {
  const namespace = getVerifiedSessionNamespace();
  if (!namespace) throw new Error("请先确认当前登录会话，再保存笔记。");
  return namespace;
};
const storageKey = (identity: string, namespace = requireNamespace()) =>
  `opening:snippet-save:v1:${encodeURIComponent(namespace)}:${identity}`;
const publish = (identity: string) => listeners.get(identity)?.forEach(listener => listener());

export function subscribeSnippetChanges(listener: () => void) {
  const namespace = getVerifiedSessionNamespace();
  if (!namespace) return () => undefined;
  changeListeners.addEventListener(namespace, listener);
  return () => changeListeners.removeEventListener(namespace, listener);
}

export function snippetSaveIdentity(input: SnippetCreateInput): string {
  return JSON.stringify([input.savedTurnId ? ["saved", input.savedTurnId] : ["ephemeral", input.provenanceId], input.title, input.text]);
}
export function readSnippetSaveReceipt(identity: string): SnippetSaveReceipt | null {
  return readAt(storageKey(identity));
}
function readAt(key: string): SnippetSaveReceipt | null {
  const cached = memory.get(key);
  if (cached) return cached;
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  const parsed = schema.parse(JSON.parse(raw));
  let receipt = parsed;
  if (parsed.status === "pending" && !flights.has(key)) receipt = { ...parsed, status: "unknown" };
  if (parsed.status === "undo-pending") receipt = { ...parsed, status: "undo-unknown" };
  memory.set(key, receipt); return receipt;
}
export function subscribeSnippetSave(identity: string, listener: () => void) {
  let key: string;
  try { key = storageKey(identity); } catch { return () => undefined; }
  const entries = listeners.get(key) ?? new Set<() => void>();
  entries.add(listener); listeners.set(key, entries);
  return () => { entries.delete(listener); if (!entries.size) listeners.delete(key); };
}
function write(key: string, receipt: SnippetSaveReceipt, beforeRequest = false) {
  if (beforeRequest) sessionStorage.setItem(key, JSON.stringify(receipt));
  memory.set(key, receipt);
  if (!beforeRequest) {
    try { sessionStorage.setItem(key, JSON.stringify(receipt)); }
    catch { /* The durable pending receipt still blocks an uncertain new write after reload. */ }
  }
  publish(key);
}
/** Starting another note is explicit and allowed only after the prior write is known saved. */
export function startAnotherSnippetSave(identity: string) {
  const key = storageKey(identity);
  if (readAt(key)?.status !== "saved") return;
  sessionStorage.removeItem(key); memory.delete(key); publish(key);
}

/** The snippets endpoint has no idempotent retry. Unknown results retain the exact input and block a new POST. */
export function saveSnippetWithReceipt(identity: string, input: SnippetCreateInput, create: (input: SnippetCreateInput) => Promise<SnippetCreateResponse>): Promise<SnippetSaveResult> {
  const namespace = requireNamespace();
  const key = storageKey(identity, namespace);
  const pending = flights.get(key);
  if (pending) return pending;
  const receipt = readAt(key);
  if (receipt?.status === "saved") return Promise.resolve({ kind: "saved", documentId: receipt.documentId });
  if (receipt) return Promise.resolve({ kind: "unknown" });
  write(key, { status: "pending", input: snippetCreateInputSchema.parse(input) }, true);
  const operation = createSnippetSaveAttempt(create).confirm(input).then(result => {
    if (!result) throw new Error("片段保存结果暂时无法读取，请先检查笔记列表。");
    if (result.kind === "failed") {
      sessionStorage.removeItem(key); memory.delete(key); publish(key);
    } else write(key, result.kind === "saved"
      ? { status: "saved", input, documentId: result.documentId, undoUntilMs: Date.now() + undoWindowMs }
      : { status: "unknown", input });
    if (result.kind === "saved") changeListeners.dispatchEvent(new Event(namespace));
    return result;
  }).finally(() => { flights.delete(key); });
  flights.set(key, operation); return operation;
}

export async function undoSnippetWithReceipt(identity: string, documentId: string, undo: (id: string) => Promise<SnippetUndoResult>): Promise<SnippetUndoResult> {
  const namespace = requireNamespace();
  const key = storageKey(identity, namespace);
  const receipt = readAt(key);
  if (receipt?.status !== "saved" || receipt.documentId !== documentId) return { kind: "unknown" };
  const savedNote = { input: receipt.input, documentId };
  write(key, { ...savedNote, status: "undo-pending" }, true);
  const result = await Promise.resolve().then(() => undo(documentId)).catch(() => ({ kind: "unknown" } as const));
  if (result.kind === "undone") {
    try { sessionStorage.removeItem(key); }
    catch { /* The pending receipt remains safe if browser storage is unavailable. */ }
    memory.delete(key);
    publish(key);
    changeListeners.dispatchEvent(new Event(namespace));
  } else {
    write(key, { ...savedNote, status: result.kind === "unknown" ? "undo-unknown" : "saved" });
  }
  return result;
}
