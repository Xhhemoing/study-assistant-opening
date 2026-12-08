"use client";

import { ArrowDownUp, ArrowUpRight, FileText, Search } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useMemo, useState } from "react";
import { EmptyState, LoadError, LoadingRows, ui } from "../design/ui";
import { displayDate, hasStringFields, useJsonList } from "../design/use-json-list";
import { DEFAULT_LIBRARY_BASE_PATH, libraryNewNotePath, libraryNotePath, type LibraryBasePath } from "../editor/library-paths";
import { useConversationObjectHref } from "../assistant/conversation-object-context";

type LibraryDocument = { id: string; title: string; lifecycle: string; updatedAt: string };
const isDocument = (value: unknown): value is LibraryDocument => hasStringFields(value, ["id", "title", "lifecycle", "updatedAt"]);
const lifecycleLabels: Record<string, string> = { scratch: "草稿", active: "使用中", archived: "已归档" };

export function LibraryDocumentList({ basePath = DEFAULT_LIBRARY_BASE_PATH, courseId, documentIds }: { basePath?: LibraryBasePath; courseId?: string; documentIds?: string[] }) {
  const objectHref = useConversationObjectHref();
  const { rows: allRows, loading, error, reload } = useJsonList<LibraryDocument>("/api/documents", "documents", isDocument);
  const rows = useMemo(() => documentIds ? allRows.filter(row => documentIds.includes(row.id)) : allRows, [allRows, documentIds]);
  const [query, setQuery] = useState(""), [lifecycle, setLifecycle] = useState("all"), [oldest, setOldest] = useState(false);
  const visible = useMemo(() => rows.filter((row) => row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) && (lifecycle === "all" || row.lifecycle === lifecycle)).sort((a, b) => ((Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0)) * (oldest ? 1 : -1)), [rows, query, lifecycle, oldest]);
  if (loading) return <LoadingRows label="正在读取笔记..." />;
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!rows.length) return <EmptyState title="还没有笔记" description={courseId ? "在这里新建的笔记会保留本课关联。" : "从一段话或一个问题开始，不必先创建课程。"} action={<Link href={libraryNewNotePath(basePath, courseId)} className={ui.primary}>创建第一篇笔记</Link>} />;
  return <div>
    <div className="mb-4 flex flex-wrap items-center gap-2"><label className="relative min-w-0 flex-1 sm:max-w-xs"><Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-3.5 text-text-3 md:top-2.5" /><input aria-label="搜索笔记标题" placeholder="搜索笔记标题…" className={`${ui.input} pl-8`} value={query} onChange={(event) => setQuery(event.target.value)} /></label><select aria-label="筛选笔记状态" value={lifecycle} onChange={(event) => setLifecycle(event.target.value)} className={`${ui.input} max-w-28`}><option value="all">全部状态</option><option value="scratch">草稿</option><option value="active">使用中</option><option value="archived">已归档</option></select><button type="button" aria-label="切换更新时间排序" aria-pressed={oldest} className={ui.quiet} onClick={() => setOldest(!oldest)}><ArrowDownUp size={12} aria-hidden="true" />{oldest ? "较早更新" : "最近更新"}</button><span role="status" className="ml-auto text-xs tabular-nums text-text-3">{visible.length} / {rows.length} 篇</span></div>
    {!visible.length ? <EmptyState title="没有找到匹配的笔记" description="换一个关键词，或恢复全部笔记。" action={<button type="button" className={ui.secondary} onClick={() => { setQuery(""); setLifecycle("all"); }}>清除筛选</button>} /> : <div className="desk-mat"><div className="desk-sheet overflow-hidden"><div aria-hidden="true" className="grid grid-cols-[minmax(0,1fr)_72px] gap-3 border-b border-line/80 bg-surface-2/45 px-4 py-2.5 text-xs font-medium text-text-3 sm:grid-cols-[minmax(0,1fr)_84px_110px_20px] sm:px-5"><span>标题</span><span>状态</span><span className="hidden sm:block">更新时间</span></div><ul aria-label="笔记列表" className="divide-y divide-line/80">{visible.map((document) => <li key={document.id}><Link href={objectHref(libraryNotePath(basePath, document.id))} className="group grid min-h-13 grid-cols-[minmax(0,1fr)_72px] items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-2/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring motion-reduce:transition-none sm:grid-cols-[minmax(0,1fr)_84px_110px_20px] sm:px-5"><span className="flex min-w-0 items-center gap-3"><span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-line/80 bg-surface-2/70 text-text-2 transition-colors group-hover:border-accent/30 group-hover:bg-accent-soft group-hover:text-accent"><FileText size={14} /></span><span className="truncate font-serif text-[15px] font-medium text-text">{document.title}</span></span><span className={`w-fit rounded-pill px-2 py-0.5 text-xs font-medium ${document.lifecycle === "active" ? "bg-accent-soft text-accent" : "bg-surface-2 text-text-2"}`}>{lifecycleLabels[document.lifecycle] ?? "其他状态"}</span><span className="hidden text-xs tabular-nums text-text-3 sm:block">{displayDate(document.updatedAt)}</span><ArrowUpRight size={13} aria-hidden="true" className="hidden text-text-3 transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-text sm:block" /></Link></li>)}</ul></div></div>}
  </div>;
}
