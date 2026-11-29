import { type SnippetCreateInput, type SnippetCreateResponse } from "@aistudy/contracts";
import { z } from "zod";
import { getVerifiedSessionIdentity } from "../../auth/session-identity";
import { OpeningApiError } from "../client/api";
import { userFacingMessage } from "../../../lib/user-facing-error";
import type { ChatMessageView } from "./message-model";

export function snippetSaveAvailability(message: ChatMessageView): "hidden" | "missing_provenance" | "query_not_supported" | "available" {
  if (message.status && message.status !== "complete") return "hidden";
  if (message.origin === "saved") {
    if (message.role !== "assistant" || message.status !== "complete" || !message.savedTurnId) return "hidden";
    return message.systemQuery ? "query_not_supported" : "available";
  }
  if (message.origin !== "ephemeral") return "hidden";
  if (message.systemQuery) return "query_not_supported";
  return message.provenanceId ? "available" : "missing_provenance";
}

/** What the user selected; `unmapped` means a selection existed but the whole answer is used instead. */
export type SelectedExcerpt = { text: string } | { unmapped: true };

export const UNMAPPED_SELECTION_NOTICE = "无法精确定位选区，已改为保存整段回答，可在下方修改。";

/** API input plus a page-only notice; dialogs send `input`, never the whole draft. */
export type SnippetDraft = { input: SnippetCreateInput; notice?: string };

export function prepareSnippetDraft(message: ChatMessageView, selection?: SelectedExcerpt): SnippetDraft | null {
  if (snippetSaveAvailability(message) !== "available") return null;
  const selected = selection && "text" in selection && selection.text.trim() ? selection.text : undefined;
  const text = selected ?? message.text;
  const input = { title: text.trim().split(/\r?\n/, 1)[0]?.slice(0, 80) || "对话片段", text,
    ...(message.origin === "saved" ? { savedTurnId: message.savedTurnId! } : { provenanceId: message.provenanceId! }) };
  return selection && "unmapped" in selection ? { input, notice: UNMAPPED_SELECTION_NOTICE } : { input };
}

export type SnippetSaveResult =
  | { kind: "saved"; documentId: string }
  | { kind: "failed"; message: string }
  | { kind: "unknown" };

export type SnippetUndoResult =
  | { kind: "undone" }
  | { kind: "failed"; message: string }
  | { kind: "unknown" };

const undoResponseSchema = z.object({ documentId: z.string().uuid(), status: z.literal("discarded") });
const undoConflictSchema = z.object({ error: z.object({ code: z.literal("CONFLICT"), message: z.string() }) });

export function snippetSessionHeaders(): Record<string, string> {
  const identity = getVerifiedSessionIdentity();
  return identity ? { "x-opening-session-namespace": `${identity.id}:${identity.workspaceId}` } : {};
}

export async function undoSavedSnippet(documentId: string): Promise<SnippetUndoResult> {
  try {
    const response = await fetch("/api/opening/snippets", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...snippetSessionHeaders() },
      body: JSON.stringify({ documentId }),
    });
    if (response.status === 409) {
      const conflict = undoConflictSchema.safeParse(await response.json().catch(() => null));
      const fallback = "笔记当前无法快捷撤销，已保留。";
      const message = conflict.success ? userFacingMessage(new Error(conflict.data.error.message), fallback) : fallback;
      return { kind: "failed", message };
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      return { kind: "failed", message: "未能撤销保存，请到笔记列表核对。" };
    }
    if (response.ok && undoResponseSchema.parse(await response.json()).documentId === documentId) {
      return { kind: "undone" };
    }
  } catch { /* The server may have processed the request before the connection was lost. */ }
  return { kind: "unknown" };
}

/** One explicit confirmation at a time; an uncertain write is never retried. */
export function createSnippetSaveAttempt(create: (input: SnippetCreateInput) => Promise<SnippetCreateResponse>) {
  let inFlight = false;
  let settled = false;
  return {
    async confirm(input: SnippetCreateInput): Promise<SnippetSaveResult | null> {
      if (inFlight || settled) return null;
      inFlight = true;
      try {
        const result = await create(input);
        settled = true;
        return { kind: "saved", documentId: result.documentId };
      } catch (error) {
        if (error instanceof OpeningApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
          return { kind: "failed", message: error.message };
        }
        settled = true;
        return { kind: "unknown" };
      } finally {
        inFlight = false;
      }
    },
  };
}
