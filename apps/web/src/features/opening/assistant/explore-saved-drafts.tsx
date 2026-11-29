"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { secondaryButtonClass } from "../design/ui";
import { displayDate } from "../design/use-json-list";
import { libraryNotePath } from "../editor/library-paths";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { subscribeSnippetChanges } from "./snippet-save-receipt";

const excerptsSchema = z.array(z.object({
  documentId: z.string().uuid(),
  title: z.string(),
  preview: z.string(),
  updatedAt: z.string(),
  conversationId: z.string().uuid().nullable(),
}));
type Excerpts = z.infer<typeof excerptsSchema>;

export function ExploreSavedDrafts() {
  const [excerpts, setExcerpts] = useState<Excerpts>([]);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh(value => value + 1), []);
  useEffect(() => subscribeSnippetChanges(reload), [reload]);
  useEffect(() => {
    const namespace = getVerifiedSessionNamespace();
    if (!namespace) return;
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && getVerifiedSessionNamespace() === namespace;
    void (async () => {
      try {
        const response = await fetch("/api/opening/snippets", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("读取摘录失败");
        const items = excerptsSchema.parse(await response.json());
        if (active()) { setExcerpts(items); setError(false); }
      } catch {
        if (active()) { setExcerpts([]); setError(true); }
      }
    })();
    return () => controller.abort();
  }, [refresh]);

  if (!error && !excerpts.length) return null;

  return <details open className="group mx-auto mb-5 w-full max-w-3xl border-b border-line pb-2">
    <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring [&::-webkit-details-marker]:hidden">
      最近保存的探索摘录
      <ChevronDown size={16} className="text-text-3 group-open:rotate-180" aria-hidden />
    </summary>
    {error ? <div className="flex flex-wrap items-center gap-2 pb-2">
      <p role="status" className="text-sm text-warn">暂时无法读取摘录。</p>
      <button type="button" onClick={reload} className={secondaryButtonClass}>重新读取</button>
    </div> : <ul className="max-h-60 divide-y divide-line overflow-y-auto">
      {excerpts.map(item => <li key={item.documentId} className="flex flex-wrap items-center justify-between gap-2 py-2 pr-1">
        <div className="min-w-0 flex-1 basis-40">
          <p className="break-words text-sm font-medium text-text">{item.title}</p>
          {item.preview ? <p className="line-clamp-2 break-words text-xs leading-5 text-text-2">{item.preview}</p> : null}
          <time dateTime={item.updatedAt} className="text-xs text-text-3">{displayDate(item.updatedAt)}</time>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className={secondaryButtonClass} href={libraryNotePath("/opening/library", item.documentId)}>打开笔记</Link>
          {item.conversationId ? <Link className={secondaryButtonClass} href={`/opening/agent?conversation=${item.conversationId}`}>回到原对话</Link> : null}
        </div>
      </li>)}
    </ul>}
  </details>;
}
