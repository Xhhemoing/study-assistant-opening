"use client";

import { FilePlus2, FileText, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ui } from "../design/ui";
import { createLearningAssetLinkClient } from "../learning-links/learning-asset-link-client";
import { DEFAULT_LIBRARY_BASE_PATH, libraryNewNotePath, libraryNotePath, type LibraryBasePath } from "./library-paths";

type CourseNoteGroup = { courseId: string; courseTitle: string; documents: { id: string; title: string }[] };
type CourseAssetsPayload = { assets?: { document?: { id?: string; title?: string } | null }[] };

export function CourseNotesPanel({ documentId, basePath = DEFAULT_LIBRARY_BASE_PATH }: { documentId: string; basePath?: LibraryBasePath }) {
  const linkClient = useMemo(() => createLearningAssetLinkClient(), []);
  const [groups, setGroups] = useState<CourseNoteGroup[] | null>(null);
  const [error, setError] = useState(""), [query, setQuery] = useState(""), [reloadToken, setReloadToken] = useState(0);
  const reload = useCallback(() => setReloadToken((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    setError("");
    setGroups(null);
    linkClient.list({ assetType: "document", assetId: documentId })
      .then(async (result) => {
        const courseMap = new Map<string, string>();
        for (const row of result.links) {
          if (row.link.status === "active" && row.link.courseId) courseMap.set(row.link.courseId, row.courseTitle ?? "已关联课程");
        }
        const entries = await Promise.all(Array.from(courseMap.entries()).map(async ([courseId, courseTitle]) => {
          const res = await fetch(`/api/courses/${encodeURIComponent(courseId)}/assets`, { cache: "no-store" });
          if (!res.ok) throw new Error("COURSE_ASSETS_FAILED");
          const body = await res.json() as CourseAssetsPayload;
          const seen = new Set<string>(), documents: { id: string; title: string }[] = [];
          for (const asset of body.assets ?? []) {
            const doc = asset.document;
            if (doc && typeof doc.id === "string" && typeof doc.title === "string" && !seen.has(doc.id)) {
              seen.add(doc.id);
              documents.push({ id: doc.id, title: doc.title });
            }
          }
          return { courseId, courseTitle, documents };
        }));
        if (active) setGroups(entries);
      })
      .catch(() => { if (active) setError("暂时无法读取同课笔记目录，请稍后重试。"); });
    return () => { active = false; };
  }, [documentId, linkClient, reloadToken]);

  const q = query.trim().toLocaleLowerCase();
  const filtered = useMemo(() => (groups ?? []).map((g) => ({
    ...g,
    documents: q ? g.documents.filter((d) => d.title.toLocaleLowerCase().includes(q)) : g.documents,
  })), [groups, q]);
  const matches = filtered.flatMap((g) => g.documents);
  const onlyMatch = matches.length === 1 ? matches[0] : null;

  return (
    <section className="space-y-3" aria-label="同课笔记目录">
      {error ? (
        <div className="flex items-center justify-between gap-2" role="alert"><p className="text-xs text-danger">{error}</p><button type="button" className={ui.quiet} onClick={reload}><RefreshCw size={13} aria-hidden="true" />重试</button></div>
      ) : groups === null ? (
        <p role="status" className="text-xs text-text-3">正在读取同课笔记…</p>
      ) : groups.length === 0 ? (
        <div className="space-y-2 rounded-xl border border-line bg-studio-paper p-3 text-xs leading-5 text-text-2">
          <p>这篇笔记尚未关联课程。可在右上角「笔记属性与关联」里关联课程后查看同课目录。</p>
          <Link className={ui.quiet} href={basePath}>返回资料库查看全部笔记</Link>
        </div>
      ) : (
        <>
          <label className="relative block"><Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 text-text-3" /><input aria-label="筛选同课笔记" placeholder="筛选同课笔记…" className={`${ui.input} pl-8`} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          {q && matches.length === 0 ? <div className="space-y-2 text-xs text-text-3"><p>没有匹配的同课笔记。</p><button type="button" className={ui.secondary} onClick={() => setQuery("")}>清除筛选</button></div> : null}
          {q && onlyMatch ? <Link className={ui.secondary} href={libraryNotePath(basePath, onlyMatch.id)}>打开唯一匹配：{onlyMatch.title}</Link> : null}
          <div className="space-y-4">
            {filtered.map((group) => (
              <div key={group.courseId} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2"><p className="truncate text-xs font-semibold text-text-2">{group.courseTitle}</p><Link className={ui.quiet} href={libraryNewNotePath(basePath, group.courseId)}><FilePlus2 size={13} aria-hidden="true" />新建</Link></div>
                <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                  {group.documents.map((doc) => {
                    const current = doc.id === documentId;
                    return <li key={doc.id}><Link href={libraryNotePath(basePath, doc.id)} aria-current={current ? "page" : undefined} className={`flex items-center gap-2 px-3 py-2 text-xs transition-colors ${current ? "bg-studio-pine-soft font-medium text-studio-pine" : "text-text hover:bg-surface-2/60"}`}><FileText size={13} aria-hidden="true" className="shrink-0 text-text-3" /><span className="truncate">{doc.title}</span></Link></li>;
                  })}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
