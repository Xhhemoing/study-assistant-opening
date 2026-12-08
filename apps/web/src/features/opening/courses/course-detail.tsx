"use client";

import type { SourceRecord } from "@aistudy/contracts";
import { builtInLessonsForCourse } from "./built-in-lessons";
import { ArrowLeft, BookOpen, ChevronDown, Zap } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { EmptyState, LoadError, LoadingRows, PageHeader, ContentGrid, tone, ui } from "../design/ui";
import { CourseLearningView, CourseSummaryPanel } from "../learning/course-view";
import type { CourseAsset, CourseSummary } from "./course-model";
import { CourseAddMaterials } from "./course-add-materials";
import { CourseInlineIntakeBar } from "./course-inline-intake-bar";
import { CourseSourcePurposeControl } from "./course-source-purpose-control";
import { CourseSettingsPanel } from "./course-settings-panel";
import { createCourseStateClient } from "./course-state-client";
import { CourseStudyActions, CourseStudyAlternatives, CourseStudyProvider } from "./course-study-actions";
import { CourseGoalForm } from "./course-goal-form";
import { CourseRoutePanel } from "./course-route-panel";
import { CourseKnowledge } from "../knowledge/course-knowledge";
import { CourseExamProgress } from "../exam-sprint/course-exam-progress";
import { MediaReader } from "../sources/media-reader";
import { createOpeningApi } from "../client/api";
import { COURSE_MATERIALS_CHANGED_EVENT } from "../inbox/global-intake-provider";
import { sourceViewerHref } from "../inbox/source-viewer";
import { startSourceRefresh } from "../inbox/source-refresh";
import { sourceStatusLabel } from "../inbox/upload-state";
import { CoursePanel, CourseTabs } from "./course-tabs";
import { legacyCourseStudyHref } from "./course-tabs-route";
import { CourseSprintMode } from "./course-sprint-mode";
import { conversationObjectHref, validConversationId } from "../assistant/conversation-links";
import { ObjectConversationContext, useConversationObjectHref } from "../assistant/conversation-object-context";
import { CourseSpaceHeader } from "./course-space";
import { LibraryDocumentList } from "../library/library-document-list";
import { LearnerStateCard } from "../teaching/learner-state-card";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { userFacingMessage } from "../../../lib/user-facing-error";

function revealCourseMaterials() {
  let node: HTMLElement | null = document.getElementById("course-assets");
  while (node) { if (node instanceof HTMLDetailsElement) node.open = true; node = node.parentElement; }
}

export function CourseContents({ assets }: { courseId: string; assets: CourseAsset[] }) {
  const objectHref = useConversationObjectHref();
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setVersions({}); setError("");
    if (assets.some(asset => asset.source)) void createOpeningApi().listSources().then(rows => {
      if (active) setVersions(Object.fromEntries(rows.map(source => [source.id, source.version])));
    }).catch(() => { if (active) setError("材料暂时无法读取，请重试或从材料库打开。"); });
    return () => { active = false; };
  }, [assets, revision]);
  return <section aria-labelledby="course-contents-heading" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold" id="course-contents-heading">本课内容</h2><a className={ui.quiet} href="#course-assets" onClick={revealCourseMaterials}>管理材料</a></div>
    {assets.length ? <ul className="space-y-2">{assets.slice(0, 5).map(asset => <li className="min-w-0 text-sm" key={asset.id}>{asset.source && versions[asset.source.id] !== undefined ? <a className="break-words text-accent underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-accent" href={objectHref(sourceViewerHref(asset.source.id, versions[asset.source.id]!))}>{asset.source.name}</a> : asset.document ? <Link className="break-words text-accent underline underline-offset-4" href={objectHref(`/opening/library/${encodeURIComponent(asset.document.id)}`)}>{asset.document.title}</Link> : <span className="break-words text-text-2">{asset.source?.name ?? "课程材料"}</span>}</li>)}</ul> : <a className={ui.secondary} href="#course-assets" onClick={revealCourseMaterials}>添加本课材料</a>}
    {assets.length > 5 ? <a className={ui.quiet} href="#course-assets" onClick={revealCourseMaterials}>查看全部 {assets.length} 份材料</a> : null}
    {error ? <p className="text-xs leading-6 text-warn" role="status">{error}<button className={ui.quiet} type="button" onClick={() => setRevision(value => value + 1)}>重试</button></p> : null}
  </section>;
}

type CourseSourceDetails = NonNullable<CourseAsset["source"]> & {
  uploadState?: SourceRecord["uploadState"];
  parseState?: SourceRecord["parseState"] | "parsing";
  error?: SourceRecord["error"];
  createdAt?: string;
};

const ASSET_ROLE_LABELS: Record<string, string> = {
  core: "核心",
  optional: "选读",
  reference: "参考",
  archive: "归档",
  primary: "主要材料",
  extra: "补充材料",
};

function assetRoleLabel(role: string): string {
  return ASSET_ROLE_LABELS[role] ?? "课程材料";
}

function assetSourceStatus(source: CourseSourceDetails | undefined): { label: string; className: string } | null {
  if (!source || (!source.parseState && !source.uploadState)) return null;
  const uploadState = source.uploadState ?? "uploaded";
  if (uploadState === "rejected") return { label: "上传被拒绝", className: `${ui.badge} ${tone.danger}` };
  const parseState = (source.parseState === "parsing" ? "running" : source.parseState ?? "not_started") as SourceRecord["parseState"];
  const failed = parseState === "failed";
  const ready = uploadState === "uploaded" && parseState === "ready";
  const stateTone = failed ? tone.danger : ready ? tone.success : tone.neutral;
  const label = sourceStatusLabel({ uploadState, parseState, error: source.error, createdAt: source.createdAt });
  return { label, className: `${ui.badge} ${stateTone}` };
}

function assetNeedsSourcePolling(assets: readonly CourseAsset[]): boolean {
  return assets.some((asset) => {
    const source = asset.source as CourseSourceDetails | undefined;
    if (!source) return false;
    const uploadState = source.uploadState ?? "uploaded";
    return uploadState === "uploaded" && ["queued", "running", "parsing"].includes(source.parseState ?? "");
  });
}

function isSourceReady(asset: CourseAsset): boolean {
  const source = asset.source as CourseSourceDetails | undefined;
  if (!source) return false;
  const uploadState = source.uploadState ?? "uploaded";
  return uploadState === "uploaded" && source.parseState === "ready";
}

export function CourseAssets({
  courseId,
  assets,
  onRemoved,
  onChanged,
  libraryHref,
  libraryMaterialsHref = "/opening/library?tab=materials",
}: {
  courseId: string;
  assets: CourseAsset[];
  onRemoved: (id: string) => void;
  onChanged?: () => void;
  libraryHref: string;
  libraryMaterialsHref?: string;
}) {
  const objectHref = useConversationObjectHref();
  const diagnostics = useDiagnosticsEnabled();
  const [selected, setSelected] = useState<CourseAsset | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [readingSourceId, setReadingSourceId] = useState<string | null>(null);
  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [seekNotice, setSeekNotice] = useState("");

  const sourceIds = useMemo(
    () => new Set(assets.flatMap((asset) => (asset.assetType === "source" && asset.source ? [asset.source.id] : []))),
    [assets],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncDeepLink = () => {
      const { sourceId, seekMs: deepSeek } = readCourseMediaDeepLink(window.location.search);
      if (sourceId && sourceIds.has(sourceId)) {
        setReadingSourceId(sourceId);
        setSeekMs(deepSeek);
        setSeekNotice(
          deepSeek != null
            ? `链接标记在 ${Math.floor(deepSeek / 1000)}s，请在下方片段中核对该位置。`
            : "已选中材料；暂无片段时间，需手动浏览时间轴。",
        );
      } else if (sourceId && sourceIds.size > 0) {
        setSeekNotice("链接中的材料不在本课媒体列表；请从下方点选，或仅打开材料库查看。");
      }
    };
    syncDeepLink();
    window.addEventListener("popstate", syncDeepLink);
    window.addEventListener("hashchange", syncDeepLink);
    return () => {
      window.removeEventListener("popstate", syncDeepLink);
      window.removeEventListener("hashchange", syncDeepLink);
    };
  }, [sourceIds]);

  async function remove() {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      await createCourseStateClient().removeAsset(courseId, selected);
      if (selected.source?.id && selected.source.id === readingSourceId) {
        setReadingSourceId(null);
        setSeekMs(null);
        setSeekNotice("");
      }
      onRemoved(selected.id); setSelected(null);
    } catch (reason) { setError(userFacingMessage(reason, "移出课程失败，请重试。")); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3">
    {!readingSourceId && seekNotice ? (
      <p className="text-xs leading-6 tabular-nums text-warn" role="status">{seekNotice}</p>
    ) : null}
    <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">{assets.map((asset) => {
    const roleLabel = assetRoleLabel(asset.role);
    const statusBadge = assetSourceStatus(asset.source as CourseSourceDetails | undefined);
    const sourceId = asset.assetType === "source" ? asset.source?.id ?? null : null;
    const isReading = Boolean(sourceId && readingSourceId === sourceId);
    return <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-2/50" key={asset.id}>
      <span className="flex min-w-0 flex-1 items-center gap-3"><BookOpen aria-hidden="true" className="shrink-0 text-accent" size={17} />{asset.document ? <Link href={objectHref(`${libraryHref}#document-${encodeURIComponent(asset.document.id)}`)} className="truncate text-sm text-text underline decoration-line-strong underline-offset-4 hover:text-accent focus-visible:ring-2 focus-visible:ring-accent">{asset.document.title}</Link> : <span className="truncate text-sm text-text">{asset.source?.name ?? "未命名课程材料"}</span>}</span>
      {statusBadge ? <span className={statusBadge.className}>{statusBadge.label}</span> : null}
      <span className="shrink-0 text-xs text-text-3">{roleLabel}</span>
      {sourceId && asset.source ? (
        <button
          type="button"
          className={isReading ? ui.secondary : ui.quiet}
          aria-expanded={isReading}
          aria-label={isReading ? `收起 ${asset.source.name} 阅读器` : `阅读 ${asset.source.name}`}
          onClick={() => {
            if (isReading) {
              setReadingSourceId(null);
              setSeekMs(null);
              setSeekNotice("");
            } else {
              setReadingSourceId(sourceId);
              setSeekMs(null);
              setSeekNotice("");
            }
          }}
        >
          <BookOpen size={13} aria-hidden="true" />
          {isReading ? "收起阅读" : "阅读"}
        </button>
      ) : null}
      <button className={ui.quiet} disabled={busy} onClick={() => { setSelected(asset); setError(""); }} type="button" aria-label={`将 ${asset.document?.title ?? asset.source?.name ?? "未命名课程材料"} 移出此课程`}>移出课程</button>
      {asset.assetType === "source" ? <CourseSourcePurposeControl courseId={courseId} sourceId={asset.assetId} sourceName={asset.source?.name ?? "课程材料"} onChanged={onChanged} /> : null}
      {diagnostics ? <p className="w-full break-all text-xs text-text-3">材料 ID：{asset.assetId} · 角色：{roleLabel}</p> : null}
      {isReading && sourceId ? (
        <div className="mt-1 w-full space-y-2 rounded-xl border border-line bg-surface-2/40 p-3.5">
          {seekNotice ? (
            <p className="text-xs leading-6 tabular-nums text-warn" role="status">{seekNotice}</p>
          ) : null}
          <MediaReader
            key={sourceId}
            sourceId={sourceId}
            source={null}
            onSeek={(ms) => { setSeekMs(ms); setSeekNotice(`已选择片段起点 ${Math.floor(ms / 1000)}s。`); }}
          />
          {seekMs != null ? (
            <p className="text-xs tabular-nums text-text-3" role="status">当前参考位置：{Math.floor(seekMs / 1000)}s（在阅读器中核对）。</p>
          ) : null}
          <p className="text-xs leading-5 text-text-3">
            若依据不能定位到片段，可仅打开材料库，暂不能定位到具体时间。
            <Link className="ml-1 text-accent underline" href={objectHref(libraryMaterialsHref)}>打开材料库</Link>
          </p>
        </div>
      ) : null}
    </li>;
  })}</ul>
    {selected ? <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/60 p-3.5"><p className="text-xs leading-6 text-text-2">将“{selected.document?.title ?? selected.source?.name ?? "未命名课程材料"}”移出此课程？原件和其他课程中的引用仍保留，此操作不会删除材料或停止模型使用。</p><div className="flex gap-2"><button className={ui.secondary} disabled={busy} onClick={() => void remove()} type="button">{busy ? "移出中…" : "确认移出此课程"}</button><button className={ui.quiet} disabled={busy} onClick={() => { setSelected(null); setError(""); }} type="button">取消</button></div></div> : null}
    {error ? <LoadError message={error} /> : null}
  </div>;
}

/** Parse course media deep-link query (CT-04 seek when segments exist). */
export function readCourseMediaDeepLink(search: string): { sourceId: string | null; seekMs: number | null } {
  try {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    const sourceId = params.get("mediaSource")?.trim() || null;
    const raw = params.get("seekMs");
    const seekMs = raw != null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : null;
    return { sourceId, seekMs };
  } catch {
    return { sourceId: null, seekMs: null };
  }
}

/** CT-01 / CT-08: list sources; mount at most one MediaReader after select. */
export function CourseMediaSection({ assets, libraryMaterialsHref = "/opening/library?tab=materials" }: { assets: CourseAsset[]; libraryMaterialsHref?: string }) {
  const objectHref = useConversationObjectHref();
  const sources = useMemo(
    () => assets.flatMap((asset) => (asset.source ? [{ id: asset.source.id, name: asset.source.name }] : [])),
    [assets],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [seekNotice, setSeekNotice] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const { sourceId, seekMs: deepSeek } = readCourseMediaDeepLink(window.location.search);
    if (sourceId && sources.some((s) => s.id === sourceId)) {
      setSelectedId(sourceId);
      setSeekMs(deepSeek);
      setSeekNotice(deepSeek != null ? `链接标记在 ${Math.floor(deepSeek / 1000)}s，请在下方片段中核对该位置。` : "已选中材料；暂无片段时间，需手动浏览时间轴。");
    } else if (sourceId) {
      setSeekNotice("链接中的材料不在本课媒体列表；请从下方点选，或仅打开材料库查看。");
    }
  }, [sources]);

  if (!sources.length) return null;
  const selected = sources.find((s) => s.id === selectedId) ?? null;

  return (
    <section id="course-media" className="scroll-mt-6 space-y-3 border-t border-line pt-5" aria-labelledby="course-media-heading">
      <div>
        <h2 className="text-sm font-semibold" id="course-media-heading">媒体阅读</h2>
        <p className="mt-1 text-xs leading-6 text-text-3">先点选一份材料再打开阅读器；不会默认挂载全部媒体。原件已保存但解析失败、仅音频转写、视觉覆盖不足会分别标明。</p>
      </div>
      <ul className="space-y-1.5" aria-label="课程媒体列表">
        {sources.map((source) => (
          <li key={source.id}>
            <button
              type="button"
              className={`min-h-11 w-full rounded-ctl border px-3.5 py-2.5 text-left text-xs transition-[border-color,background-color,color,box-shadow] duration-150 ${selectedId === source.id ? "border-accent/40 bg-accent-soft font-medium text-accent shadow-card" : "border-line bg-surface text-text hover:border-line-strong hover:bg-surface-2/50"}`}
              aria-pressed={selectedId === source.id}
              onClick={() => { setSelectedId(source.id); setSeekMs(null); setSeekNotice(""); }}
            >
              {source.name}
            </button>
          </li>
        ))}
      </ul>
      {seekNotice ? <p className="text-xs leading-6 tabular-nums text-warn" role="status">{seekNotice}</p> : null}
      {selected ? (
        <MediaReader
          key={selected.id}
          sourceId={selected.id}
          source={null}
          onSeek={(ms) => { setSeekMs(ms); setSeekNotice(`已选择片段起点 ${Math.floor(ms / 1000)}s。`); }}
        />
      ) : (
        <p className="text-xs text-text-3" role="status">尚未选择材料。点上方名称打开一份阅读器。</p>
      )}
      {selected && seekMs != null ? (
        <p className="text-xs tabular-nums text-text-3" role="status">当前参考位置：{Math.floor(seekMs / 1000)}s（在阅读器中核对）。</p>
      ) : null}
      <p className="text-xs leading-5 text-text-3">
        若依据不能定位到片段，可仅打开材料库，暂不能定位到具体时间。
        <Link className="ml-1 text-accent underline" href={objectHref(libraryMaterialsHref)}>打开材料库</Link>
      </p>
    </section>
  );
}

/** A missing or foreign course is final: show a way back instead of a retry. */
export const COURSE_NOT_FOUND = "找不到这门课程";
export const courseReadMissing = (status: number) => status === 404 || status === 400;

export function useCourseBundle(id: string) {
  const [course, setCourse] = useState<CourseSummary | null>(null);
  const [assets, setAssets] = useState<CourseAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([fetch(`/api/courses/${encodeURIComponent(id)}`, { cache: "no-store" }), fetch(`/api/courses/${encodeURIComponent(id)}/assets`, { cache: "no-store" })])
      .then(async ([courseResponse, assetResponse]) => {
        if (courseReadMissing(courseResponse.status)) { if (active) setError(COURSE_NOT_FOUND); return; }
        if (!courseResponse.ok || !assetResponse.ok) throw new Error();
        const courseBody = await courseResponse.json() as { course?: CourseSummary };
        const assetBody = await assetResponse.json() as { assets?: CourseAsset[] };
        if (!courseBody.course) throw new Error();
        if (active) { setCourse(courseBody.course); setAssets(assetBody.assets ?? []); }
      })
      .catch(() => { if (active) setError("课程内容加载失败，请重试。"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, reloadToken]);

  return { course, assets, setCourse, setAssets, loading, error, reload: () => setReloadToken((value) => value + 1) };
}

export type CourseDetailSurface = "opening" | "learn";

const COURSE_DETAIL_PATHS: Record<CourseDetailSurface, {
  coursesList: string;
  libraryMaterials: string;
  libraryNotes: string;
  today: string;
  upload: (courseId: string) => string;
  openingActions: boolean;
}> = {
  opening: {
    coursesList: "/opening/courses",
    libraryMaterials: "/opening/library?tab=materials",
    libraryNotes: "/opening/library?tab=notes",
    today: "/opening/today",
    upload: (courseId) => `/opening/library?tab=materials&courseId=${encodeURIComponent(courseId)}#upload`,
    openingActions: true,
  },
  learn: {
    coursesList: "/learn/courses",
    libraryMaterials: "/library?tab=materials",
    libraryNotes: "/library?tab=notes",
    today: "/learn",
    upload: (courseId) => `/library?tab=materials&courseId=${encodeURIComponent(courseId)}#upload`,
    openingActions: false,
  },
};

/** Real-API course page for Opening and legacy /learn links. Never uses mock study data. */
export function CourseDetail({ id, surface = "opening", mode, conversationId }: { id: string; surface?: CourseDetailSurface; mode?: "sprint"; conversationId?: string }) {
  const router = useRouter();
  const paths = COURSE_DETAIL_PATHS[surface];
  const grouped = paths.openingActions;
  const objectHref = (href: string) => conversationObjectHref(href, conversationId);
  const { course, assets, setCourse, setAssets, loading, error, reload } = useCourseBundle(id);
  const [knowledgeRefreshToken, setKnowledgeRefreshToken] = useState(0);
  const [routeRefreshToken, setRouteRefreshToken] = useState(0);
  const [assetRefreshToken, setAssetRefreshToken] = useState(0);
  useEffect(() => {
    const onMaterialsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ courseId?: string }>).detail;
      if (detail?.courseId && detail.courseId !== id) return;
      setAssetRefreshToken((value = 0) => value + 1);
      setKnowledgeRefreshToken((value = 0) => value + 1);
      setRouteRefreshToken((value = 0) => value + 1);
    };
    window.addEventListener(COURSE_MATERIALS_CHANGED_EVENT, onMaterialsChanged);
    return () => window.removeEventListener(COURSE_MATERIALS_CHANGED_EVENT, onMaterialsChanged);
  }, [id]);
  useEffect(() => {
    if (!assetRefreshToken) return;
    let active = true;
    void fetch(`/api/courses/${encodeURIComponent(id)}/assets`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const assetBody = await response.json() as { assets?: CourseAsset[] };
        if (active && Array.isArray(assetBody.assets)) setAssets(assetBody.assets);
      })
      .catch(() => { /* keep current course assets on silent refresh failure */ });
    return () => { active = false; };
  }, [id, assetRefreshToken, setAssets]);
  const shouldPollSources = Boolean(course && course.id === id && !loading && !error) && assetNeedsSourcePolling(assets);
  const readySourceCount = assets.filter(isSourceReady).length;
  useEffect(() => {
    if (!shouldPollSources) return;
    let active = true;
    const stop = startSourceRefresh({
      refresh: async () => {
        const response = await fetch(`/api/courses/${encodeURIComponent(id)}/assets`, { cache: "no-store" });
        if (!response.ok) throw new Error();
        const assetBody = await response.json() as { assets?: CourseAsset[] };
        if (!active || !Array.isArray(assetBody.assets)) return;
        setAssets(assetBody.assets);
        const nextReadyCount = assetBody.assets.filter(isSourceReady).length;
        if (nextReadyCount !== readySourceCount || !assetNeedsSourcePolling(assetBody.assets)) {
          setKnowledgeRefreshToken((value = 0) => value + 1);
          setRouteRefreshToken((value = 0) => value + 1);
        }
      },
      onError: () => {},
    });
    return () => { active = false; stop(); };
  }, [id, shouldPollSources, readySourceCount, setAssets]);
  useEffect(() => {
    if (!paths.openingActions || mode === "sprint") return;
    function followLegacyStudyLink() {
      const href = legacyCourseStudyHref(id, window.location.search, window.location.hash);
      if (href) router.replace(href);
    }
    followLegacyStudyLink();
    window.addEventListener("hashchange", followLegacyStudyLink);
    return () => window.removeEventListener("hashchange", followLegacyStudyLink);
  }, [id, mode, paths.openingActions, router]);
  if (loading || (course && course.id !== id)) return <LoadingRows label="正在读取课程…" />;
  if (error === COURSE_NOT_FOUND) return <section className="p-5"><EmptyState title="找不到这门课程" description="课程可能已被删除，或链接不完整。" action={<Link className={ui.primary} href={paths.coursesList}><ArrowLeft size={14} aria-hidden="true" />返回课程列表</Link>} /></section>;
  if (error || !course) return <section className="p-5"><Link className={ui.quiet} href={paths.coursesList}><ArrowLeft size={14} aria-hidden="true" />返回课程</Link><LoadError message={error || "找不到这门课程。"} onRetry={reload} /></section>;
  if (paths.openingActions && mode === "sprint") return <CourseSprintMode key={id} course={course} />;

  const bumpKnowledge = () => setKnowledgeRefreshToken((value = 0) => value + 1);
  const bumpCrossTab = () => {
    setKnowledgeRefreshToken((value = 0) => value + 1);
    setRouteRefreshToken((value = 0) => value + 1);
  };
  const refreshCourseMaterials = () => {
    setAssetRefreshToken((value = 0) => value + 1);
    bumpCrossTab();
  };

  const studyActions = <CourseStudyActions assetCount={assets.length} opening={paths.openingActions} courseId={id} courseTitle={course.title} archived={Boolean(course.archivedAt)} />;
  const settings = <CourseSettingsPanel key={id} course={course} grouped={grouped} onChange={(saved) => setCourse((current) => current?.id === saved.id ? saved : current)} />;
  const goal = <section aria-labelledby="course-goal-settings-heading" className="space-y-3 border-t border-line pt-5"><h2 id="course-goal-settings-heading" className="text-base font-semibold">目标与学习安排</h2><CourseGoalForm courseId={id} /></section>;
  const materials = <section id="course-assets" aria-labelledby="course-assets-heading" className="scroll-mt-6 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold tabular-nums" id="course-assets-heading">课程材料 · {assets.length}</h2>
      <div className="flex flex-wrap items-center gap-2"><CourseAddMaterials courseId={id} assets={assets} onAdded={refreshCourseMaterials} /><Link className={ui.quiet} href={objectHref(paths.libraryMaterials)}>打开资料</Link></div>
    </div>
    {paths.openingActions ? <CourseInlineIntakeBar courseId={id} onAttached={refreshCourseMaterials} disabled={Boolean(course.archivedAt)} /> : null}
    <div id={paths.openingActions ? "course-media" : undefined} className="scroll-mt-6">
      {assets.length ? <CourseAssets key={id} courseId={id} assets={assets} libraryHref={paths.libraryNotes} libraryMaterialsHref={paths.libraryMaterials} onRemoved={(assetId) => { setAssets((current) => current.filter((asset) => asset.id !== assetId)); bumpCrossTab(); }} onChanged={refreshCourseMaterials} /> : <EmptyState title="还没有课程材料" description={paths.openingActions ? "直接在上方拖入、粘贴或选择文件原地上传，或点「添加材料」从资料库中挂入。" : "点「添加材料」从资料中选择，或「上传并归入本课」直接上传。"} action={<Link className={ui.quiet} href={objectHref(paths.upload(id))}>上传并归入本课</Link>} />}
    </div>
  </section>;

  const page = <section className="flex min-h-full flex-col bg-bg text-text">
    {paths.openingActions ? <CourseSpaceHeader courseId={id} title={course.title} archived={Boolean(course.archivedAt)} /> : <PageHeader title={course.title} action={<Link className={ui.quiet} href={paths.coursesList}><ArrowLeft size={14} aria-hidden="true" />全部课程</Link>} />}
    <div className="flex-1"><ContentGrid className="px-5 py-5">
      {paths.openingActions ? <CourseTabs courseId={id} conversationId={conversationId} grouped={grouped}>
        <CoursePanel name="overview">
          {studyActions}
          <div className="flex flex-wrap items-center gap-2.5">
            {!course.archivedAt && assets.length > 0 ? (
              <Link className={ui.secondary} href={objectHref(`/opening/sprint?courseId=${encodeURIComponent(id)}&minutes=30`)}>
                <Zap size={14} aria-hidden="true" />
                30 分钟快速突击
              </Link>
            ) : null}
            <Link className={ui.quiet} href={objectHref(`/opening/courses/${encodeURIComponent(id)}?tab=units#course-learning-route`)}>全课路线</Link>
            <Link className={ui.quiet} href={objectHref(`/opening/map?context=course&id=course/${encodeURIComponent(id)}`)}>知识地图</Link>
          </div>
          {goal}
          <CourseExamProgress courseId={id} />
        </CoursePanel>
        <CoursePanel name="practice" secondary={grouped}>
          {course.archivedAt ? <p className="text-sm text-text-2">课程已归档。恢复课程后可继续练习，已有记录仍保留。</p> : <div className="flex flex-wrap gap-2"><Link className={ui.primary} href={objectHref(`/opening/courses/${encodeURIComponent(id)}/study?mode=practice`)}>开始独立练习</Link><Link className={ui.secondary} href={objectHref(`/opening/courses/${encodeURIComponent(id)}/exam`)}>真题与考前练习</Link><Link className={ui.quiet} href={objectHref(`/opening/sprint?courseId=${encodeURIComponent(id)}`)}>考前冲刺</Link></div>}
        </CoursePanel>
        <CoursePanel name="review" secondary={grouped}>
          <Link className={ui.primary} href={objectHref("/opening/review")}>开始到期复习</Link>
          <p className="text-sm text-text-2">复习页汇集各门课的到期任务。本课的学习与补测也保留在任务列表中。</p>
        </CoursePanel>
        <CoursePanel name="units" secondary={grouped} summary="全课路线与单元目录">
          <CourseContents courseId={id} assets={assets} />
          <div id="course-units" className="scroll-mt-6"><CourseStudyAlternatives courseId={id} archived={Boolean(course.archivedAt)} /></div>
          <CourseRoutePanel courseId={id} archived={Boolean(course.archivedAt)} grouped={grouped} originalConversationId={conversationId} refreshToken={routeRefreshToken ?? 0} onKnowledgeRebuilt={bumpKnowledge} onChanged={bumpKnowledge} />
          <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">课程单元</h2><Link className={ui.quiet} href={objectHref(`/opening/map?context=course&id=course/${encodeURIComponent(id)}`)}>知识地图</Link></div><p className="text-sm leading-6 text-text-2">从课程的知识关联和完整目录选择下一步。</p><CourseKnowledge courseId={id} knowledgeRefreshToken={knowledgeRefreshToken ?? 0} /></section>
          {builtInLessonsForCourse(id, course).length ? <section className="space-y-3 border-t border-line pt-5"><h2 className="text-base font-semibold">现成的线性代数课</h2><p className="text-sm leading-6 text-text-2">图示、思考与独立练习都已备好，不会替换本课程的任务或学习进度。</p><div className="flex flex-wrap gap-2">{builtInLessonsForCourse(id, course).map(lesson => <Link key={lesson.id} className={ui.secondary} href={objectHref(lesson.href)}>{lesson.label}</Link>)}</div></section> : null}
        </CoursePanel>
        <CoursePanel name="materials">
          {materials}
        </CoursePanel>
        <CoursePanel name="notes">
          <div className="flex flex-wrap gap-2"><Link className={ui.primary} href={`/opening/library/new?courseId=${encodeURIComponent(id)}`}>写本课笔记</Link><Link className={ui.quiet} href={objectHref(`/opening/library?tab=notes&courseId=${encodeURIComponent(id)}`)}>打开本课笔记</Link></div>
          <LibraryDocumentList basePath="/opening/library" courseId={id} documentIds={assets.flatMap(asset => asset.document ? [asset.document.id] : [])} />
        </CoursePanel>
        <CoursePanel name="progress">
          <details className="group rounded-card border border-line bg-surface px-4 py-3 shadow-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-sm font-medium text-text [&::-webkit-details-marker]:hidden">
              <span>学习进展与记录</span>
              <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-200 ease-out-strong group-open:rotate-180" />
            </summary>
            <div className="space-y-4 pt-3">
              <h2 className="text-base font-semibold">学习进展与记录</h2>
              <p className="text-sm leading-6 text-text-2">回顾练习结果、用过的提示和独立完成情况。</p>
              <LearnerStateCard courseId={id} />
              <CourseSummaryPanel courseId={id} />
            </div>
          </details>
          <details className="group rounded-card border border-line bg-surface px-4 py-3 shadow-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-sm font-medium text-text [&::-webkit-details-marker]:hidden">
              <span>课程设置</span>
              <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-200 ease-out-strong group-open:rotate-180" />
            </summary>
            <div className="pt-3">{settings}</div>
          </details>
        </CoursePanel>
      </CourseTabs> : <>
        {studyActions}<CourseLearningView courseId={id} />
        <section className="space-y-5 border-t border-line pt-4" aria-label="课程资料与设置"><CourseKnowledge courseId={id} knowledgeRefreshToken={knowledgeRefreshToken ?? 0} />{materials}{settings}</section>
      </>}
    </ContentGrid></div>
  </section>;
  const wrappedPage = conversationId && validConversationId(conversationId)
    ? <ObjectConversationContext.Provider value={conversationId}>{page}</ObjectConversationContext.Provider>
    : page;
  return paths.openingActions ? <CourseStudyProvider key={id} courseId={id}>{wrappedPage}</CourseStudyProvider> : wrappedPage;
}
