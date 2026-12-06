"use client";

import type { SourceRecord } from "@aistudy/contracts";
import { builtInLessonsForCourse } from "./built-in-lessons";
import { ArrowLeft, BookOpen, ChevronDown } from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, LoadError, LoadingRows, PageHeader, ContentGrid, tone, ui } from "../design/ui";
import { CourseLearningView, CourseSummaryPanel } from "../learning/course-view";
import type { CourseAsset, CourseSummary } from "./course-model";
import { CourseAddMaterials } from "./course-add-materials";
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
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { useOpeningLocale, type OpeningCopy } from "../opening-copy";

function revealCourseMaterials() {
  let node: HTMLElement | null = document.getElementById("course-assets");
  while (node) { if (node instanceof HTMLDetailsElement) node.open = true; node = node.parentElement; }
}

export function CourseContents({ assets }: { courseId: string; assets: CourseAsset[] }) {
  const { copy } = useOpeningLocale();
  const t = copy.courseDetail;
  const objectHref = useConversationObjectHref();
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setVersions({}); setError("");
    if (assets.some(asset => asset.source)) void createOpeningApi().listSources().then(rows => {
      if (active) setVersions(Object.fromEntries(rows.map(source => [source.id, source.version])));
    }).catch(() => { if (active) setError("materials_read_error"); });
    return () => { active = false; };
  }, [assets, revision]);
  return <section aria-labelledby="course-contents-heading" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold" id="course-contents-heading">{t.contentsHeading}</h2><a className={ui.quiet} href="#course-assets" onClick={revealCourseMaterials}>{t.manageMaterials}</a></div>
    {assets.length ? <ul className="space-y-2">{assets.slice(0, 5).map(asset => <li className="min-w-0 text-sm" key={asset.id}>{asset.source && versions[asset.source.id] !== undefined ? <a className="break-words text-accent underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-accent" href={objectHref(sourceViewerHref(asset.source.id, versions[asset.source.id]!))}>{asset.source.name}</a> : asset.document ? <Link className="break-words text-accent underline underline-offset-4" href={objectHref(`/opening/library/${encodeURIComponent(asset.document.id)}`)}>{asset.document.title}</Link> : <span className="break-words text-text-2">{asset.source?.name ?? t.courseMaterialFallback}</span>}</li>)}</ul> : <a className={ui.secondary} href="#course-assets" onClick={revealCourseMaterials}>{t.addCourseMaterials}</a>}
    {assets.length > 5 ? <a className={ui.quiet} href="#course-assets" onClick={revealCourseMaterials}>{t.viewAllMaterials(assets.length)}</a> : null}
    {error ? <p className="text-xs leading-6 text-warn" role="status">{t.materialsReadError}<button className={ui.quiet} type="button" onClick={() => setRevision(value => value + 1)}>{t.retry}</button></p> : null}
  </section>;
}

type CourseSourceDetails = NonNullable<CourseAsset["source"]> & {
  uploadState?: SourceRecord["uploadState"];
  parseState?: SourceRecord["parseState"] | "parsing";
  error?: SourceRecord["error"];
  createdAt?: string;
};

function assetRoleLabel(role: string, roles: OpeningCopy["courseDetail"]["roles"]): string {
  return (roles as Record<string, string>)[role] ?? roles.fallback;
}

function assetSourceStatus(source: CourseSourceDetails | undefined, uploadRejectedLabel: string): { label: string; className: string } | null {
  if (!source || (!source.parseState && !source.uploadState)) return null;
  const uploadState = source.uploadState ?? "uploaded";
  if (uploadState === "rejected") return { label: uploadRejectedLabel, className: `${ui.badge} ${tone.danger}` };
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

export function CourseAssets({ courseId, assets, onRemoved, onChanged, libraryHref }: { courseId: string; assets: CourseAsset[]; onRemoved: (id: string) => void; onChanged?: () => void; libraryHref: string }) {
  const { copy } = useOpeningLocale();
  const t = copy.courseDetail;
  const objectHref = useConversationObjectHref();
  const diagnostics = useDiagnosticsEnabled();
  const [selected, setSelected] = useState<CourseAsset | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function remove() {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      await createCourseStateClient().removeAsset(courseId, selected);
      onRemoved(selected.id); setSelected(null);
    } catch (reason) { setError(userFacingMessage(reason, t.removeFromCourseFailed)); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3"><ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-card">{assets.map((asset) => {
    const roleLabel = assetRoleLabel(asset.role, t.roles);
    const statusBadge = assetSourceStatus(asset.source as CourseSourceDetails | undefined, t.uploadRejected);
    const displayName = asset.document?.title ?? asset.source?.name ?? t.unnamedMaterialFallback;
    return <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-2/50" key={asset.id}>
      <span className="flex min-w-0 flex-1 items-center gap-3"><BookOpen aria-hidden="true" className="shrink-0 text-accent" size={17} />{asset.document ? <Link href={objectHref(`${libraryHref}#document-${encodeURIComponent(asset.document.id)}`)} className="truncate text-sm text-text underline decoration-line-strong underline-offset-4 hover:text-accent focus-visible:ring-2 focus-visible:ring-accent">{asset.document.title}</Link> : <span className="truncate text-sm text-text">{asset.source?.name ?? t.unnamedMaterialFallback}</span>}</span>
      {statusBadge ? <span className={statusBadge.className}>{statusBadge.label}</span> : null}
      <span className="shrink-0 text-xs text-text-3">{roleLabel}</span><button className={ui.quiet} disabled={busy} onClick={() => { setSelected(asset); setError(""); }} type="button" aria-label={t.removeFromCourseAria(displayName)}>{t.removeFromCourse}</button>
      {asset.assetType === "source" ? <CourseSourcePurposeControl courseId={courseId} sourceId={asset.assetId} sourceName={asset.source?.name ?? t.courseMaterialFallback} onChanged={onChanged} /> : null}
      {diagnostics ? <p className="w-full break-all text-xs text-text-3">{t.diagnosticAssetMeta(asset.assetId, roleLabel)}</p> : null}
    </li>;
  })}</ul>
    {selected ? <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/60 p-3.5"><p className="text-xs leading-6 text-text-2">{t.removeConfirmPrompt(selected.document?.title ?? selected.source?.name ?? t.unnamedMaterialFallback)}</p><div className="flex gap-2"><button className={ui.secondary} disabled={busy} onClick={() => void remove()} type="button">{busy ? t.removing : t.confirmRemove}</button><button className={ui.quiet} disabled={busy} onClick={() => { setSelected(null); setError(""); }} type="button">{t.cancel}</button></div></div> : null}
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
  const { copy } = useOpeningLocale();
  const t = copy.courseDetail;
  const objectHref = useConversationObjectHref();
  const sources = useMemo(
    () => assets.flatMap((asset) => (asset.source ? [{ id: asset.source.id, name: asset.source.name }] : [])),
    [assets],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [seekMs, setSeekMs] = useState<number | null>(null);
  const [seekNoticeKind, setSeekNoticeKind] = useState<
    | null
    | { kind: "deep_link_marked"; seconds: number }
    | { kind: "selected_no_segments" }
    | { kind: "not_in_list" }
    | { kind: "segment_selected"; seconds: number }
  >(null);

  const appliedDeepLinkRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncDeepLink = () => {
      const { sourceId, seekMs: deepSeek } = readCourseMediaDeepLink(window.location.search);
      if (!sourceId) {
        appliedDeepLinkRef.current = null;
        return;
      }
      const deepLinkKey = `${sourceId}:${deepSeek ?? ""}`;
      if (appliedDeepLinkRef.current === deepLinkKey) return;
      if (sources.some((s) => s.id === sourceId)) {
        appliedDeepLinkRef.current = deepLinkKey;
        setSelectedId(sourceId);
        setSeekMs(deepSeek);
        setSeekNoticeKind(
          deepSeek != null
            ? { kind: "deep_link_marked", seconds: Math.floor(deepSeek / 1000) }
            : { kind: "selected_no_segments" },
        );
      } else {
        setSeekNoticeKind({ kind: "not_in_list" });
      }
    };
    syncDeepLink();
    window.addEventListener("popstate", syncDeepLink);
    return () => window.removeEventListener("popstate", syncDeepLink);
  }, [sources]);

  if (!sources.length) return null;
  const selected = sources.find((s) => s.id === selectedId) ?? null;
  const seekNotice =
    seekNoticeKind === null
      ? ""
      : seekNoticeKind.kind === "deep_link_marked"
        ? t.mediaDeepLinkMarked(seekNoticeKind.seconds)
        : seekNoticeKind.kind === "selected_no_segments"
          ? t.mediaSelectedNoSegments
          : seekNoticeKind.kind === "not_in_list"
            ? t.mediaNotInCourseList
            : t.mediaSegmentSelected(seekNoticeKind.seconds);

  return (
    <section id="course-media" className="scroll-mt-6 space-y-3 border-t border-line pt-5" aria-labelledby="course-media-heading">
      <div>
        <h2 className="text-sm font-semibold" id="course-media-heading">{t.mediaHeading}</h2>
        <p className="mt-1 text-xs leading-6 text-text-3">{t.mediaDescription}</p>
      </div>
      <ul className="space-y-1.5" aria-label={t.mediaListLabel}>
        {sources.map((source) => (
          <li key={source.id}>
            <button
              type="button"
              className={`min-h-11 w-full rounded-ctl border px-3.5 py-2.5 text-left text-xs transition-[border-color,background-color,color,box-shadow] duration-150 ${selectedId === source.id ? "border-accent/40 bg-accent-soft font-medium text-accent shadow-card" : "border-line bg-surface text-text hover:border-line-strong hover:bg-surface-2/50"}`}
              aria-pressed={selectedId === source.id}
              onClick={() => { setSelectedId(source.id); setSeekMs(null); setSeekNoticeKind(null); }}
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
          onSeek={(ms) => { setSeekMs(ms); setSeekNoticeKind({ kind: "segment_selected", seconds: Math.floor(ms / 1000) }); }}
        />
      ) : (
        <p className="text-xs text-text-3" role="status">{t.mediaNoneSelected}</p>
      )}
      {selected && seekMs != null ? (
        <p className="text-xs tabular-nums text-text-3" role="status">{t.mediaCurrentReference(Math.floor(seekMs / 1000))}</p>
      ) : null}
      <p className="text-xs leading-5 text-text-3">
        {t.mediaFallbackHint}
        <Link className="ml-1 text-accent underline" href={objectHref(libraryMaterialsHref)}>{copy.terms.viewSource}</Link>
      </p>
    </section>
  );
}

/** A missing or foreign course is final: show a way back instead of a retry. */
export const COURSE_NOT_FOUND = "找不到这门课程";
export const courseReadMissing = (status: number) => status === 404 || status === 400;

export function useCourseBundle(id: string, { includeAssets = true } = {}) {
  const [course, setCourse] = useState<CourseSummary | null>(null);
  const [assets, setAssets] = useState<CourseAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const loadedCourseIdRef = useRef(id);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    if (loadedCourseIdRef.current !== id) {
      loadedCourseIdRef.current = id;
      setCourse(null);
      setAssets([]);
    }
    setLoading(true);
    setError("");
    const url = `/api/courses/${encodeURIComponent(id)}`;
    Promise.all([
      fetch(url, { cache: "no-store", signal: controller.signal }),
      includeAssets ? fetch(`${url}/assets`, { cache: "no-store", signal: controller.signal }) : null,
    ])
      .then(async ([courseResponse, assetResponse]) => {
        if (!active) return;
        if (courseReadMissing(courseResponse.status)) { setCourse(null); setAssets([]); setError(COURSE_NOT_FOUND); return; }
        if (!courseResponse.ok || (assetResponse && !assetResponse.ok)) throw new Error();
        const courseBody = await courseResponse.json() as { course?: CourseSummary };
        const assetBody = assetResponse ? await assetResponse.json() as { assets?: CourseAsset[] } : null;
        if (!courseBody.course) throw new Error();
        if (active) { setCourse(courseBody.course); setAssets(assetBody?.assets ?? []); }
      })
      .catch(() => { if (active && !controller.signal.aborted) setError("课程内容加载失败，请重试。"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [id, includeAssets, reloadToken]);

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
  const { studySessionV2 } = useOpeningCapabilities();
  const grouped = paths.openingActions && studySessionV2;
  const objectHref = (href: string) => conversationObjectHref(href, conversationId);
  const { course, assets, setCourse, setAssets, loading, error, reload } = useCourseBundle(id);
  const [knowledgeRefreshToken, setKnowledgeRefreshToken] = useState(0);
  const [routeRefreshToken, setRouteRefreshToken] = useState(0);
  const [assetRefreshToken, setAssetRefreshToken] = useState(0);
  const { copy } = useOpeningLocale();
  const t = copy.courseDetail;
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
  if (loading) return <LoadingRows label={t.loadingCourse} />;
  if (error === COURSE_NOT_FOUND) return <section className="p-5"><EmptyState title={t.notFoundTitle} description={t.notFoundDescription} action={<Link className={ui.primary} href={paths.coursesList}><ArrowLeft size={14} aria-hidden="true" />{t.backToCourseList}</Link>} /></section>;
  if (error || !course) return <section className="p-5"><Link className={ui.quiet} href={paths.coursesList}><ArrowLeft size={14} aria-hidden="true" />{t.backToCourses}</Link><LoadError message={error || t.loadFailed} onRetry={reload} /></section>;
  if (course.id !== id) return <LoadingRows label={t.loadingCourse} />;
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
  const goal = <section aria-labelledby="course-goal-settings-heading" className="space-y-3 border-t border-line pt-5"><h2 id="course-goal-settings-heading" className="text-base font-semibold">{t.goalAndPlanHeading}</h2><CourseGoalForm courseId={id} /></section>;
  const materials = <section id="course-assets" aria-labelledby="course-assets-heading" className="scroll-mt-6 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold tabular-nums" id="course-assets-heading">{t.courseMaterialsHeading(assets.length)}</h2>
      <div className="flex flex-wrap items-center gap-2"><CourseAddMaterials courseId={id} assets={assets} onAdded={refreshCourseMaterials} /><Link className={ui.quiet} href={objectHref(paths.libraryMaterials)}>{copy.terms.viewSource}</Link></div>
    </div>
    {assets.length ? <CourseAssets key={id} courseId={id} assets={assets} libraryHref={paths.libraryNotes} onRemoved={(assetId) => { setAssets((current) => current.filter((asset) => asset.id !== assetId)); bumpCrossTab(); }} onChanged={refreshCourseMaterials} /> : <EmptyState title={t.emptyMaterialsTitle} description={t.emptyMaterialsDescription} action={<Link className={ui.quiet} href={objectHref(paths.upload(id))}>{t.uploadToCourse}</Link>} />}
  </section>;

  const page = <section className="flex min-h-full flex-col bg-bg text-text">
    {paths.openingActions ? <CourseSpaceHeader courseId={id} title={course.title} archived={Boolean(course.archivedAt)} /> : <PageHeader title={course.title} action={<Link className={ui.quiet} href={paths.coursesList}><ArrowLeft size={14} aria-hidden="true" />{t.allCourses}</Link>} />}
    <div className="flex-1"><ContentGrid className="px-5 py-5">
      {paths.openingActions ? <CourseTabs courseId={id} conversationId={conversationId} grouped={grouped}>
        <CoursePanel name="overview">
          {grouped ? <h2 className="text-base font-semibold">{t.studyPlanHeading}</h2> : null}
          {studyActions}
          <div className="flex flex-wrap items-center gap-3">
            <Link className={ui.quiet} href={objectHref(`/opening/courses/${encodeURIComponent(id)}?tab=units#course-learning-route`)}>{t.fullCourseRoute}</Link>
            <Link className={ui.quiet} href={objectHref(`/opening/map?context=course&id=course/${encodeURIComponent(id)}`)}>{t.knowledgeMap}</Link>
            {!course.archivedAt ? <Link className={ui.quiet} href={objectHref(`/opening/courses/${encodeURIComponent(id)}/teachback`)}>{copy.terms.explainItBack}</Link> : null}
          </div>
          {grouped ? <>{goal}<CourseExamProgress courseId={id} /></> : <><CourseContents courseId={id} assets={assets} /><Link className={ui.quiet} href={objectHref(`/opening/courses/${encodeURIComponent(id)}?tab=units`)}>{t.allUnitsAndOutline}</Link></>}
        </CoursePanel>
        <CoursePanel name="practice" secondary={grouped}>
          {course.archivedAt ? <p className="text-sm text-text-2">{t.archivedPracticeNotice}</p> : <div className="flex flex-wrap gap-2"><Link className={ui.primary} href={objectHref(`/opening/courses/${encodeURIComponent(id)}/study?mode=practice`)}>{t.startIndependentPractice}</Link><Link className={ui.secondary} href={objectHref(`/opening/courses/${encodeURIComponent(id)}/exam`)}>{t.examPractice}</Link><Link className={ui.quiet} href={objectHref(`/opening/sprint?courseId=${encodeURIComponent(id)}`)}>{t.examSprint}</Link></div>}
          {!grouped ? <CourseExamProgress courseId={id} /> : null}
        </CoursePanel>
        <CoursePanel name="review" secondary={grouped}>
          <Link className={ui.primary} href={objectHref("/opening/review")}>{t.startDueReview}</Link>
          {!grouped ? <CourseStudyAlternatives courseId={id} archived={Boolean(course.archivedAt)} /> : null}
          <p className="text-sm text-text-2">{t.reviewHubHint}</p>
        </CoursePanel>
        <CoursePanel name="notes">
          <div className="flex flex-wrap gap-2"><Link className={ui.primary} href={`/opening/library/new?courseId=${encodeURIComponent(id)}`}>{t.writeCourseNote}</Link><Link className={ui.quiet} href={objectHref(`/opening/library?tab=notes&courseId=${encodeURIComponent(id)}`)}>{t.openCourseNotes}</Link></div>
          <LibraryDocumentList basePath="/opening/library" courseId={id} documentIds={assets.flatMap(asset => asset.document ? [asset.document.id] : [])} />
        </CoursePanel>
        <CoursePanel name="units">
          {grouped ? <><h2 className="text-base font-semibold">{t.chapterRouteHeading}</h2><CourseContents courseId={id} assets={assets} /></> : null}
          <div id="course-units" className="scroll-mt-6"><CourseStudyAlternatives courseId={id} archived={Boolean(course.archivedAt)} /></div>
          <CourseRoutePanel courseId={id} archived={Boolean(course.archivedAt)} grouped={grouped} originalConversationId={conversationId} refreshToken={routeRefreshToken ?? 0} onKnowledgeRebuilt={bumpKnowledge} onChanged={bumpKnowledge} />
          <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{t.courseUnitsHeading}</h2><Link className={ui.quiet} href={objectHref(`/opening/map?context=course&id=course/${encodeURIComponent(id)}`)}>{t.knowledgeMap}</Link></div><p className="text-sm leading-6 text-text-2">{t.courseUnitsHint}</p><CourseKnowledge courseId={id} knowledgeRefreshToken={knowledgeRefreshToken ?? 0} /></section>
          {builtInLessonsForCourse(id, course).length ? <section className="space-y-3 border-t border-line pt-5"><h2 className="text-base font-semibold">{t.builtInLinearAlgebraHeading}</h2><p className="text-sm leading-6 text-text-2">{t.builtInLinearAlgebraHint}</p><div className="flex flex-wrap gap-2">{builtInLessonsForCourse(id, course).map(lesson => <Link key={lesson.id} className={ui.secondary} href={objectHref(lesson.href)}>{lesson.label}</Link>)}</div></section> : null}
        </CoursePanel>
        <CoursePanel name="progress">
          <h2 className="text-base font-semibold">{t.progressAndRecordsHeading}</h2>
          <p className="text-sm leading-6 text-text-2">{t.progressAndRecordsHint}</p>
          {!grouped ? goal : null}
          <LearnerStateCard courseId={id} />{!grouped ? <CourseExamProgress courseId={id} /> : null}<CourseSummaryPanel courseId={id} />
        </CoursePanel>
        <CoursePanel name="materials">{materials}<CourseMediaSection assets={assets} libraryMaterialsHref={paths.libraryMaterials} />{grouped ? <details className="group rounded-card border border-line bg-surface px-4 py-3 shadow-card"><summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-sm font-medium text-text [&::-webkit-details-marker]:hidden"><span>{t.courseSettingsSummary}</span><ChevronDown size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-200 ease-out-strong group-open:rotate-180" /></summary><div className="pt-3">{settings}</div></details> : settings}</CoursePanel>
      </CourseTabs> : <>
        {studyActions}<CourseLearningView courseId={id} />
        <section className="space-y-5 border-t border-line pt-4" aria-label={t.legacyMaterialsAndSettingsAria}><CourseKnowledge courseId={id} knowledgeRefreshToken={knowledgeRefreshToken ?? 0} />{materials}<CourseMediaSection assets={assets} libraryMaterialsHref={paths.libraryMaterials} />{settings}</section>
      </>}
    </ContentGrid></div>
  </section>;
  const wrappedPage = conversationId && validConversationId(conversationId)
    ? <ObjectConversationContext.Provider value={conversationId}>{page}</ObjectConversationContext.Provider>
    : page;
  return paths.openingActions ? <CourseStudyProvider key={id} courseId={id}>{wrappedPage}</CourseStudyProvider> : wrappedPage;
}
