"use client";
import { useState } from "react";
import { conversationObjectHref } from "./conversation-links";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { hasStringFields, useJsonList } from "../design/use-json-list";
import { createInsertSnippetStorageKey } from "../editor/snippet-insert";
import { libraryNotePath } from "../editor/library-paths";
import { TransitionLink } from "../v3/motion/view-transition";

type Note = { id: string; title: string; lifecycle: string };
const isNote = (value: unknown): value is Note => hasStringFields(value, ["id", "title", "lifecycle"]);

export function NoteDestination({ text, en, conversationId }: { text: string; en: boolean; conversationId?: string | null }) {
  const [namespace] = useState(getVerifiedSessionNamespace);
  const [id] = useState(() => safeRandomUUID());
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const { rows, error, loading, reload } = useJsonList<Note>("/api/documents", "documents", isNote);
  const visible = rows.filter(note => note.lifecycle !== "archived" && note.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="space-y-2">
    <input className="min-h-11 w-full rounded-ctl border border-line bg-bg px-3 text-base" aria-label={en ? "Find notes" : "查找已有笔记"}
      placeholder={en ? "Search by title" : "搜笔记标题，打开后选择插入位置"} value={query} onChange={e => setQuery(e.target.value)} />
    {failed && <p role="alert">{en ? "Unable to transfer. Check account and browser storage." : "暂存失败，请检查账号与浏览器存储。原文已保留。"}</p>}
    {error ? <button type="button" onClick={reload}>{en ? "Retry" : "重试读取"}</button> : loading ? <p role="status">…</p> :
      !visible.length ? <p>{en ? "No matching notes" : "没有匹配的笔记"}</p> :
      <ul className="max-h-44 overflow-auto">{visible.map(note => <li key={note.id}>
        <TransitionLink className="flex min-h-11 items-center break-all text-studio-pine" href={conversationObjectHref(libraryNotePath("/opening/library", note.id) + "?insertSnippet=" + id, conversationId)}
          onClick={event => {
            if (!namespace || namespace !== getVerifiedSessionNamespace() || event.metaKey || event.ctrlKey || event.shiftKey) {
              event.preventDefault(); setFailed(true); return;
            }
            try { sessionStorage.setItem(createInsertSnippetStorageKey(id), JSON.stringify({ namespace, documentId: note.id, text, conversationId: conversationId ?? undefined })); }
            catch { event.preventDefault(); setFailed(true); }
          }}>{note.title}</TransitionLink>
      </li>)}</ul>}
  </section>;
}
