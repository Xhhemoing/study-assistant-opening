"use client";

import { BookOpen, ChevronDown, ClipboardPaste, FilePlus2, Files, Network, Upload } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aistudy/ui";
import { createOpeningApi, type OpeningApi } from "../client/api";
import { PageHeader } from "../design/ui";
import { LibraryDocumentList } from "./library-document-list";
import { libraryNewNotePath, type LibraryBasePath } from "../editor/library-paths";
import { LearnerStateCard } from "../teaching/learner-state-card";
import { CourseNotes } from "../courses/course-note";
import { MaterialLibrary } from "./material-library";
import type { SourceViewerTarget } from "../inbox/source-viewer";
import { openingUploadAccept, supportedUploadTypesLabel, uploadFileRejection } from "../inbox/upload-dropzone";
import { FileDropOverlay, useFileDropZone } from "../v3/motion/file-drop-overlay";
import { ExternalAiCaptureCard } from "../imports-text/external-ai-capture-card";

export type LibraryFileBatch = { id: number; files: File[] };
const tabs = [{ id: "notes", label: "笔记", icon: BookOpen }, { id: "materials", label: "材料", icon: Files }];
const MATERIAL_FILTER_KEYS = ["courseId", "q", "kind", "status", "sort", "listPage", "view"] as const;
function hasMaterialFilterInLocation(): boolean {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  return MATERIAL_FILTER_KEYS.some(key => Boolean(params.get(key)));
}
const selectedTab = (tab: string | undefined, preferMaterials = false) =>
  tab === "materials" ? "materials" : tab === "notes" ? "notes" : preferMaterials ? "materials" : "notes";

export function LibraryView({ tab, basePath = "/opening/library", api: supplied, courseId = null, initialOpen = null, hasMaterialFilter, timeZone }: { tab?: string; basePath?: LibraryBasePath; api?: OpeningApi; courseId?: string | null; initialOpen?: SourceViewerTarget | null; hasMaterialFilter?: boolean; timeZone?: string }) {
  const [filterQuery, setFilterQuery] = useState("");
  const [activeCourseId, setActiveCourseId] = useState(courseId);
  const [selected, setSelected] = useState(() => selectedTab(tab, Boolean(initialOpen) || Boolean(hasMaterialFilter)));
  const [incomingFiles, setIncomingFiles] = useState<LibraryFileBatch | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [materialsEmpty, setMaterialsEmpty] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureMounted, setCaptureMounted] = useState(false);
  const [captureRefreshRevision, setCaptureRefreshRevision] = useState(0);
  const captureId = useId();
  const nextBatch = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => setActiveCourseId(courseId), [courseId]);
  useEffect(() => {
    if (tab === "materials" || tab === "notes") {
      setSelected(tab);
      return;
    }
    setSelected(
      Boolean(initialOpen) || (hasMaterialFilter ?? hasMaterialFilterInLocation())
        ? "materials"
        : "notes",
    );
  }, [tab, initialOpen, hasMaterialFilter]);
  const api = useMemo(() => supplied ?? createOpeningApi(), [supplied]);
  const resolveTimeZone = useMemo(() => {
    let pending: Promise<string | undefined> | undefined;
    return () => {
      if (timeZone !== undefined) return Promise.resolve(timeZone);
      if (!pending) pending = typeof api.getPlanningSettings === "function"
        ? Promise.resolve().then(() => api.getPlanningSettings()).then(result => result.settings?.timeZone).catch(() => undefined)
        : Promise.resolve(undefined);
      return pending;
    };
  }, [api, timeZone]);
  useEffect(() => { void resolveTimeZone(); }, [resolveTimeZone]);

  function changeTab(next: string) {
    const value = selectedTab(next);
    setSelected(value);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", value);
    // Keep reading identities and filters intact when switching categories.
    window.history.replaceState(window.history.state, "", url);
  }
  const uploadLocked = uploadBusy || Boolean(incomingFiles);
  function acceptFiles(files: File[]) {
    if (!files.length) return;
    if (uploadLocked) { setFileError("当前文件仍在上传，请完成后再添加。"); return; }
    const checked = files.map(file => ({ file, error: uploadFileRejection(file) }));
    setFileError(checked.flatMap(item => item.error ? [item.error] : []).join(" ") || null);
    const accepted = checked.filter(item => !item.error).map(item => item.file);
    if (accepted.length) {
      setIncomingFiles({ id: ++nextBatch.current, files: accepted });
      changeTab("materials");
    }
  }
  const { dragging, dropZoneProps } = useFileDropZone({
    disabled: uploadLocked,
    ignoreDefaultPrevented: true,
    onDropFiles: acceptFiles,
    onBlockedDrop: () => setFileError("当前文件仍在上传，请完成后再添加。"),
  });

  return <section className="relative flex min-h-full min-w-0 flex-col bg-bg text-text" {...dropZoneProps}>
    <PageHeader
      title="资料库"
      action={
        <button
          type="button"
          className={
            selected === "materials" && materialsEmpty
              ? "inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-4 text-sm font-medium text-text transition-colors hover:border-studio-pine/45 hover:text-studio-pine disabled:opacity-45"
              : "inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-studio-pine px-4 text-sm font-medium text-studio-on-pine transition-opacity hover:opacity-90 disabled:opacity-45"
          }
          disabled={uploadLocked}
          onClick={() => picker.current?.click()}
        >
          <Upload size={15} aria-hidden="true" />
          {selected === "materials" && materialsEmpty ? "上传" : "上传材料"}
        </button>
      }
    />
    <input ref={picker} className="sr-only" tabIndex={-1} type="file" disabled={uploadLocked} multiple accept={openingUploadAccept} aria-label="上传材料" onChange={event => { acceptFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    <FileDropOverlay
      active={dragging}
      title="松开文件，添加到资料"
      description={`支持类型：${supportedUploadTypesLabel(openingUploadAccept)}`}
    />
    {fileError ? <p role="alert" className="mx-auto w-full max-w-[1040px] px-4 pt-3 text-sm text-danger sm:px-6">{fileError}</p> : null}
    {tab === "review" ? <p className="mx-auto w-full max-w-[1040px] px-4 pt-3 text-sm text-text-2 sm:px-6">AI 记忆已移至<Link className="font-medium text-studio-pine hover:underline" href="/opening/agent?panel=suggestions&tab=memory">AI 建议与记忆</Link>。</p> : null}
    <Tabs value={selected} onValueChange={changeTab} className="min-w-0 flex-1">
      <div className="mx-auto w-full max-w-[1040px] px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line">
          <TabsList aria-label="知识库分类" className="border-b-0">{tabs.map(({ id, label, icon: Icon }) => <TabsTrigger key={id} value={id}><Icon size={15} aria-hidden="true" />{label}</TabsTrigger>)}</TabsList>
          <div className="flex flex-wrap items-center gap-1 pb-1.5 sm:pb-0">
            {selected === "notes" ? <Link className="inline-flex min-h-9 items-center gap-1.5 rounded-[9px] bg-studio-pine-soft px-3 text-xs font-medium text-studio-pine transition-colors hover:bg-studio-pine hover:text-studio-on-pine" href={libraryNewNotePath(basePath, activeCourseId)}><FilePlus2 size={14} aria-hidden="true" />新建笔记</Link> : null}
            <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-[9px] px-2.5 text-xs font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine" aria-controls={captureId} aria-expanded={captureOpen && selected === "materials"} onClick={() => { setCaptureMounted(true); if (selected !== "materials") { changeTab("materials"); setCaptureOpen(true); } else setCaptureOpen(value => !value); }}><ClipboardPaste size={14} aria-hidden="true" />粘贴讲解</button>
            <Link className="inline-flex min-h-9 items-center gap-1.5 rounded-[9px] px-2.5 text-xs font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine" href={activeCourseId ? `/opening/map?context=course&id=course/${encodeURIComponent(activeCourseId)}` : "/opening/map"}><Network size={14} aria-hidden="true" />知识地图</Link>
            <Link className="inline-flex min-h-9 items-center rounded-[9px] px-2.5 text-xs font-medium text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine" href="/opening/review?tab=staging">待激活箱</Link>
            {activeCourseId ? <Link className="inline-flex min-h-9 items-center rounded-[9px] px-2.5 text-xs font-medium text-studio-pine hover:underline" href={`${basePath}?tab=${selected}${filterQuery}`}>查看全部{selected === "notes" ? "笔记" : "材料"}</Link> : null}
          </div>
        </div>
      </div>
      <TabsContent value="materials" forceMount className="mx-auto w-full max-w-[1040px] px-4 py-6 sm:px-6"><div id={captureId} hidden={!captureOpen} className="mb-5">{captureMounted ? <ExternalAiCaptureCard courseId={activeCourseId} timeZone={timeZone} resolveTimeZone={resolveTimeZone} onSaved={() => setCaptureRefreshRevision(value => value + 1)} /> : null}</div><MaterialLibrary api={api} refreshRevision={captureRefreshRevision} onCourseChange={setActiveCourseId} onFilterQueryChange={setFilterQuery} courseId={activeCourseId} initialOpen={selected === "materials" ? initialOpen : null} incomingFiles={incomingFiles} onIncomingFilesAccepted={() => setIncomingFiles(null)} onUploadBusyChange={setUploadBusy} onUploadRequested={() => picker.current?.click()} uploadDisabled={uploadLocked} onEmptyChange={setMaterialsEmpty} hideUploadPicker /></TabsContent>
      <TabsContent value="notes" className="mx-auto w-full max-w-[1040px] space-y-6 px-4 py-6 sm:px-6">{activeCourseId ? <CourseNotes courseId={activeCourseId} /> : <LibraryDocumentList basePath={basePath} />}<details className="group border-t border-line pt-4 text-xs text-text-2"><summary className="flex min-h-9 cursor-pointer list-none items-center justify-between font-medium text-text-2 hover:text-studio-pine [&::-webkit-details-marker]:hidden"><span>查看关联学习记录</span><ChevronDown size={14} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-200 group-open:rotate-180" /></summary><div className="pt-2"><LearnerStateCard courseId={activeCourseId ?? undefined} /></div></details></TabsContent>
    </Tabs>
  </section>;
}
