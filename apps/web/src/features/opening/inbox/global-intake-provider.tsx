"use client";

import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  FolderInput,
  FolderPlus,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SourceRecord } from "@aistudy/contracts";
import { createOpeningApi, resolveUploadPutUrl, type OpeningApi } from "../client/api";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import { normalizeCourseSlug, type CourseSummary } from "../courses/course-model";
import {
  createCourseSourcePurposeClient,
  type CourseSourcePurpose,
  type CourseSourcePurposeClient,
} from "../courses/course-source-purpose-client";
import {
  executeCourseBootstrap,
  inferCourseTitleFromFiles,
  inferSourcePurposeSuggestion,
  QUICK_PURPOSE_PILLS,
  readCourseBootstrapDraft,
  saveCourseBootstrapDraft,
  type ConfirmedCourseSourcePurpose,
  type CourseBootstrapDraft,
} from "../courses/quick-purpose-classify";
import { ui as v3ui } from "../v3/ui/controls";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { putPrivateBytes } from "./put-private";
import { sourceViewerHref } from "./source-viewer";
import { createUploadClient } from "./upload-client";
import { uploadErrorMessage } from "./upload-error";
import {
  openingUploadAccept,
  uploadBatchRejection,
  uploadFileRejection,
} from "./upload-preflight";
import { createUploadQueue, type UploadQueueItem } from "./upload-queue";
import { sourceStatusLabel } from "./upload-state";

export const COURSE_MATERIALS_CHANGED_EVENT = "aistudy:course-materials-changed";

const COURSE_ROUTE_PATTERN =
  /^\/opening\/courses\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

export function extractCourseIdFromPath(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  return COURSE_ROUTE_PATTERN.exec(pathname)?.[1] ?? null;
}

export function broadcastCourseMaterialsChanged(courseId: string, sourceIds: readonly string[] = []): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(COURSE_MATERIALS_CHANGED_EVENT, {
      detail: { courseId, sourceIds: [...sourceIds] },
    }),
  );
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/html": "html",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

function formatTimeStamp(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function normalizePastedFile(file: File, now = new Date()): File {
  if (file.name && file.name.trim().length > 0) return file;
  const normalizedMime = file.type.trim().toLowerCase();
  const ext = MIME_EXTENSIONS[normalizedMime] ?? "png";
  const prefix = normalizedMime.startsWith("image/") || !normalizedMime ? "粘贴截图" : "粘贴文件";
  const nextName = `${prefix}-${formatTimeStamp(now)}.${ext}`;
  const renamed = new File([file], nextName, {
    type: file.type || "image/png",
    lastModified: file.lastModified || now.getTime(),
  });
  if (typeof renamed.arrayBuffer !== "function" && typeof file.arrayBuffer === "function") {
    Object.defineProperty(renamed, "arrayBuffer", {
      value: () => file.arrayBuffer(),
      configurable: true,
    });
  }
  return renamed;
}

export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined, now = new Date()): File[] {
  if (!clipboardData) return [];
  const fromItems: File[] = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) fromItems.push(normalizePastedFile(file, now));
      }
    }
  }
  if (fromItems.length) return fromItems;
  if (clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files).map((file) => normalizePastedFile(file, now));
  }
  return [];
}

function hasFileDragPayload(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer?.types) return false;
  return Array.from(dataTransfer.types).includes("Files");
}

function hasBlockingDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('dialog[open], [role="dialog"][data-state="open"], [data-global-intake-modal="true"]'),
  );
}

function makeCourseSlug(title: string): string {
  const normalized = normalizeCourseSlug(title);
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(16).slice(2, 10);
  return normalized ? `${normalized.slice(0, 48)}-${suffix}` : `course-${suffix}`;
}

export type GlobalPendingIntakeItem = {
  source: SourceRecord;
  courseId: string | null;
  purpose: ConfirmedCourseSourcePurpose;
  isExamLike: boolean;
  suggestionReason: string;
  addedAt: string;
  error?: string;
};

export type IntakeFilesOptions = {
  courseId?: string | null;
  openModal?: boolean;
};

export type GlobalIntakeContextValue = {
  pendingItems: readonly GlobalPendingIntakeItem[];
  pendingForCourse: (courseId: string) => GlobalPendingIntakeItem[];
  queueItems: readonly UploadQueueItem[];
  uploadingCount: number;
  parsingCount: number;
  failedCount: number;
  pendingCount: number;
  intakeFiles: (files: File[], options?: IntakeFilesOptions) => Promise<void>;
  retryItem: (queueId: string) => Promise<void>;
  dismissItem: (queueId: string) => void;
  removePendingItem: (sourceId: string) => void;
  clearPendingItems: (sourceIds?: readonly string[]) => void;
  refreshPendingSources: () => Promise<void>;
  openClassifyModal: () => void;
  closeClassifyModal: () => void;
};

const NOOP_CONTEXT: GlobalIntakeContextValue = {
  pendingItems: [],
  pendingForCourse: () => [],
  queueItems: [],
  uploadingCount: 0,
  parsingCount: 0,
  failedCount: 0,
  pendingCount: 0,
  intakeFiles: async () => undefined,
  retryItem: async () => undefined,
  dismissItem: () => undefined,
  removePendingItem: () => undefined,
  clearPendingItems: () => undefined,
  refreshPendingSources: async () => undefined,
  openClassifyModal: () => undefined,
  closeClassifyModal: () => undefined,
};

const GlobalIntakeContext = createContext<GlobalIntakeContextValue>(NOOP_CONTEXT);

export function useGlobalIntake(): GlobalIntakeContextValue {
  return useContext(GlobalIntakeContext);
}

type ProviderProps = {
  children: ReactNode;
  api?: OpeningApi;
  coursePurposeClient?: CourseSourcePurposeClient;
  pathname?: string;
  fetcher?: typeof fetch;
};

export function GlobalIntakeProvider({
  children,
  api: providedApi,
  coursePurposeClient: providedPurposeClient,
  pathname: providedPathname,
  fetcher: providedFetcher,
}: ProviderProps) {
  const routerPathname = usePathname();
  const currentPathname =
    providedPathname ?? routerPathname ?? (typeof window !== "undefined" ? window.location.pathname : "");
  const routeCourseId = extractCourseIdFromPath(currentPathname);
  const routeCourseIdRef = useRef<string | null>(routeCourseId);
  routeCourseIdRef.current = routeCourseId;

  const api = useMemo(() => providedApi ?? createOpeningApi(), [providedApi]);
  const purposeClient = useMemo(
    () => providedPurposeClient ?? createCourseSourcePurposeClient(providedFetcher),
    [providedPurposeClient, providedFetcher],
  );
  const httpFetch = useCallback<typeof fetch>(
    (input, init) => (providedFetcher ? providedFetcher(input, init) : fetch(input, init)),
    [providedFetcher],
  );

  const uploadClient = useMemo(
    () =>
      createUploadClient({
        begin: (input, identity, signal) => api.beginUpload(input, identity, signal),
        complete: (id, identity) => api.completeUpload(id, identity),
        put: (url, body, onProgress, mime, identity, signal) =>
          putPrivateBytes(url, body, mime, (loaded) => onProgress(loaded), undefined, identity, signal),
        resolvePutUrl: resolveUploadPutUrl,
        refreshTicket: (id, identity, signal) => api.refreshUploadTicket(id, identity, signal),
      }),
    [api],
  );

  const queue = useMemo(
    () =>
      createUploadQueue((file, onBytes, resume, operation) =>
        uploadClient.uploadFile(file, {
          uploadId: operation?.uploadId,
          signal: operation?.signal,
          expectedIdentity: operation?.expectedIdentity,
          onBytes,
          ...(resume
            ? {
                resumeSourceId: resume.sourceId,
                ticket: resume.ticket,
                completionPending: resume.completionPending,
              }
            : {}),
        }),
      ),
    [uploadClient],
  );

  const [queueItems, setQueueItems] = useState<UploadQueueItem[]>([]);
  const [pendingItems, setPendingItems] = useState<GlobalPendingIntakeItem[]>([]);
  const [draggingGlobal, setDraggingGlobal] = useState(false);
  const [notice, setNotice] = useState<string>("");
  const [capsuleExpanded, setCapsuleExpanded] = useState(false);
  const [classifyOpen, setClassifyOpen] = useState(false);
  const [completedCourseId, setCompletedCourseId] = useState<string | null>(null);

  // Batch classify modal state
  const [classifyMode, setClassifyMode] = useState<"existing" | "new">("existing");
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [coursesError, setCoursesError] = useState("");
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [newCourseTitle, setNewCourseTitle] = useState<string>("");
  const [titleEdited, setTitleEdited] = useState(false);
  const [bootstrapDraft, setBootstrapDraft] = useState<CourseBootstrapDraft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState("");

  const queueTargetCourseRef = useRef(new Map<string, { courseId: string | null; openModal: boolean }>());
  const promotedQueueIdsRef = useRef(new Set<string>());
  const dragDepthRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const modalItems = useMemo(
    () => pendingItems.filter((item) => item.courseId === null),
    [pendingItems],
  );

  // Sync suggested title when modal items change and user has not manually edited it or started a bootstrap draft.
  useEffect(() => {
    if (!titleEdited && !bootstrapDraft && modalItems.length > 0) {
      setNewCourseTitle(inferCourseTitleFromFiles(modalItems.map((item) => item.source.name)));
    }
  }, [modalItems, titleEdited, bootstrapDraft]);

  const loadCourses = useCallback(async () => {
    setCoursesLoading(true);
    setCoursesError("");
    try {
      const response = await httpFetch("/api/courses?includeArchived=true", { cache: "no-store" });
      if (!response.ok) throw new Error("读取课程列表失败");
      const body = (await response.json()) as { courses?: CourseSummary[] };
      const activeCourses = Array.isArray(body.courses)
        ? body.courses.filter((course) => !course.archivedAt)
        : [];
      if (!mountedRef.current) return;
      setCourses(activeCourses);
      setSelectedCourseId((current) => {
        if (current && activeCourses.some((course) => course.id === current)) return current;
        return activeCourses[0]?.id ?? "";
      });
      if (activeCourses.length === 0) {
        setClassifyMode("new");
      }
    } catch {
      if (mountedRef.current) setCoursesError("课程列表暂时无法读取，可先新建课程或重试。");
    } finally {
      if (mountedRef.current) setCoursesLoading(false);
    }
  }, [httpFetch]);

  useEffect(() => {
    if (!classifyOpen) return;
    void loadCourses();
  }, [classifyOpen, loadCourses]);

  // Escape closes classify modal when not submitting.
  useEffect(() => {
    if (!classifyOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        event.preventDefault();
        setClassifyOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [classifyOpen, submitting]);

  const syncQueueSnapshot = useCallback((snapshot: UploadQueueItem[]) => {
    if (!mountedRef.current) return;
    setQueueItems(snapshot);

    const newlySaved: Array<{ source: SourceRecord; courseId: string | null; openModal: boolean }> = [];
    for (const row of snapshot) {
      if (row.state === "saved" && row.source && !promotedQueueIdsRef.current.has(row.id)) {
        promotedQueueIdsRef.current.add(row.id);
        const target = queueTargetCourseRef.current.get(row.id) ?? {
          courseId: routeCourseIdRef.current,
          openModal: routeCourseIdRef.current === null,
        };
        newlySaved.push({ source: row.source, courseId: target.courseId, openModal: target.openModal });
      }
    }

    if (!newlySaved.length) return;

    const nowIso = new Date().toISOString();
    setPendingItems((current) => {
      const existingIds = new Set(current.map((item) => item.source.id));
      const additions: GlobalPendingIntakeItem[] = [];
      for (const entry of newlySaved) {
        if (existingIds.has(entry.source.id)) continue;
        existingIds.add(entry.source.id);
        const suggestion = inferSourcePurposeSuggestion(entry.source.name);
        additions.push({
          source: entry.source,
          courseId: entry.courseId,
          purpose: suggestion.suggested,
          isExamLike: suggestion.isExamLike,
          suggestionReason: suggestion.reason,
          addedAt: nowIso,
        });
      }
      return additions.length ? [...current, ...additions] : current;
    });

    // Notify course pages if files were dropped onto a course route.
    const byCourse = new Map<string, string[]>();
    let shouldOpenClassify = false;
    for (const entry of newlySaved) {
      if (entry.courseId) {
        const list = byCourse.get(entry.courseId) ?? [];
        list.push(entry.source.id);
        byCourse.set(entry.courseId, list);
      } else if (entry.openModal) {
        shouldOpenClassify = true;
      }
    }
    for (const [cid, sourceIds] of byCourse.entries()) {
      broadcastCourseMaterialsChanged(cid, sourceIds);
    }
    if (shouldOpenClassify) {
      setCompletedCourseId(null);
      setClassifyOpen(true);
    }
  }, []);

  const intakeFiles = useCallback(
    async (files: File[], options?: IntakeFilesOptions) => {
      if (!files.length) return;
      const targetCourseId =
        options && "courseId" in options ? (options.courseId ?? null) : routeCourseIdRef.current;
      const openModal = options?.openModal ?? targetCourseId === null;

      const batchErr = uploadBatchRejection(files);
      if (batchErr) {
        setNotice(batchErr);
        return;
      }
      const accepted: File[] = [];
      const rejected: string[] = [];
      for (const file of files) {
        const reason = uploadFileRejection(file, openingUploadAccept);
        if (reason) rejected.push(reason);
        else accepted.push(file);
      }
      setNotice(rejected.length ? rejected.join(" ") : "");
      if (!accepted.length) return;

      try {
        const added = queue.addFiles(accepted);
        for (const item of added) {
          queueTargetCourseRef.current.set(item.id, { courseId: targetCourseId, openModal });
        }
        syncQueueSnapshot(queue.snapshot());
        await queue.start(syncQueueSnapshot);
        syncQueueSnapshot(queue.snapshot());
      } catch (reason) {
        if (mountedRef.current) {
          setNotice(uploadErrorMessage(reason, "文件添加未完成，请重试。"));
        }
      }
    },
    [queue, syncQueueSnapshot],
  );

  const retryItem = useCallback(
    async (queueId: string) => {
      setNotice("");
      try {
        await queue.retry(queueId, syncQueueSnapshot);
        syncQueueSnapshot(queue.snapshot());
      } catch (reason) {
        if (mountedRef.current) {
          setNotice(uploadErrorMessage(reason, "重试上传失败，请稍后再试。"));
        }
      }
    },
    [queue, syncQueueSnapshot],
  );

  const dismissItem = useCallback(
    (queueId: string) => {
      queueTargetCourseRef.current.delete(queueId);
      queue.dismiss(queueId, syncQueueSnapshot);
    },
    [queue, syncQueueSnapshot],
  );

  const removePendingItem = useCallback((sourceId: string) => {
    setPendingItems((current) => current.filter((item) => item.source.id !== sourceId));
  }, []);

  const clearPendingItems = useCallback((sourceIds?: readonly string[]) => {
    if (!sourceIds) {
      setPendingItems([]);
      saveCourseBootstrapDraft(null);
      setBootstrapDraft(null);
      return;
    }
    const idSet = new Set(sourceIds);
    setPendingItems((current) => current.filter((item) => !idSet.has(item.source.id)));
  }, []);

  const refreshPendingSources = useCallback(async () => {
    try {
      const latest = await api.listSources();
      if (!mountedRef.current) return;
      const byId = new Map(latest.map((row) => [row.id, row]));
      setPendingItems((current) =>
        current.map((item) => {
          const updated = byId.get(item.source.id);
          return updated ? { ...item, source: updated } : item;
        }),
      );
    } catch {
      /* Refresh is best-effort. */
    }
  }, [api]);

  const pendingForCourse = useCallback(
    (courseId: string) => pendingItems.filter((item) => item.courseId === courseId),
    [pendingItems],
  );

  // Global window drag-and-drop & paste listeners.
  useEffect(() => {
    const onDragEnter = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFileDragPayload(event.dataTransfer) || hasBlockingDialogOpen()) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDraggingGlobal(true);
    };

    const onDragOver = (event: DragEvent) => {
      if (event.defaultPrevented || !hasFileDragPayload(event.dataTransfer) || hasBlockingDialogOpen()) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setDraggingGlobal(true);
    };

    const onDragLeave = (event: DragEvent) => {
      if (!hasFileDragPayload(event.dataTransfer)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDraggingGlobal(false);
    };

    const onDrop = (event: DragEvent) => {
      dragDepthRef.current = 0;
      setDraggingGlobal(false);
      if (event.defaultPrevented || !hasFileDragPayload(event.dataTransfer) || hasBlockingDialogOpen()) return;
      event.preventDefault();
      const droppedFiles = Array.from(event.dataTransfer?.files ?? []);
      if (droppedFiles.length) void intakeFiles(droppedFiles);
    };

    const resetDrag = () => {
      dragDepthRef.current = 0;
      setDraggingGlobal(false);
    };

    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || hasBlockingDialogOpen()) return;
      const pastedFiles = extractClipboardFiles(event.clipboardData);
      // Plain text paste must never be intercepted.
      if (!pastedFiles.length) return;
      event.preventDefault();
      void intakeFiles(pastedFiles);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("blur", resetDrag);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("blur", resetDrag);
      window.removeEventListener("paste", onPaste);
    };
  }, [intakeFiles]);

  const setItemPurpose = (sourceId: string, purpose: ConfirmedCourseSourcePurpose) => {
    setPendingItems((current) =>
      current.map((item) => (item.source.id === sourceId ? { ...item, purpose, error: undefined } : item)),
    );
  };

  const askSourceWithAi = (source: SourceRecord) => {
    openAssistantDrawer(
      `/opening/assistant?source=${encodeURIComponent(source.id)}&version=${source.version}`,
    );
  };

  const parkInLibrary = () => {
    const ids = modalItems.map((item) => item.source.id);
    clearPendingItems(ids);
    setModalError("");
    setBootstrapDraft(null);
    saveCourseBootstrapDraft(null);
    setClassifyOpen(false);
  };

  const handleConfirmBatch = async () => {
    if (submitting || modalItems.length === 0) return;
    if (classifyMode === "existing" && !selectedCourseId) {
      setModalError("请先选择一门课程，或切换到「新建课程并归入」。");
      return;
    }
    const cleanTitle = newCourseTitle.trim() || inferCourseTitleFromFiles(modalItems.map((item) => item.source.name));

    setSubmitting(true);
    setModalError("");

    const savedDraft = bootstrapDraft ?? readCourseBootstrapDraft();
    const overlapsSavedDraft = Boolean(
      savedDraft && modalItems.some((item) => savedDraft.items.some((entry) => entry.sourceId === item.source.id)),
    );
    const canReuseDraft = Boolean(
      savedDraft &&
      savedDraft.mode === classifyMode &&
      (classifyMode === "new"
        ? (Boolean(savedDraft.courseId) && overlapsSavedDraft) || savedDraft.courseTitle === cleanTitle
        : savedDraft.courseId === selectedCourseId),
    );

    const draft: CourseBootstrapDraft = {
      draftId: canReuseDraft && savedDraft
        ? savedDraft.draftId
        : typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `draft-${Date.now()}`,
      mode: classifyMode,
      courseId: classifyMode === "existing" ? selectedCourseId : canReuseDraft && savedDraft ? savedDraft.courseId : null,
      courseTitle: canReuseDraft && savedDraft && savedDraft.courseId ? savedDraft.courseTitle : cleanTitle,
      courseSlug: canReuseDraft && savedDraft ? savedDraft.courseSlug : makeCourseSlug(cleanTitle),
      items: modalItems.map((item) => ({
        sourceId: item.source.id,
        name: item.source.name,
        purpose: item.purpose,
        attached: false,
      })),
      updatedAt: new Date().toISOString(),
    };

    try {
      const outcome = await executeCourseBootstrap(draft, {
        createCourse: async (input) => {
          const response = await httpFetch("/api/courses", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
          });
          const body = (await response.json().catch(() => null)) as { course?: { id?: string }; error?: { message?: string } } | null;
          if (!response.ok || !body?.course?.id) {
            throw new Error(
              response.status === 409
                ? "课程可能已创建，正在核对或请刷新课程列表。"
                : "新建课程未完成，请重试；已上传的原件均已保留。",
            );
          }
          return { id: body.course.id };
        },
        findCourseBySlug: async (slug) => {
          const response = await httpFetch("/api/courses?includeArchived=true", { cache: "no-store" });
          if (!response.ok) return null;
          const body = (await response.json().catch(() => null)) as { courses?: CourseSummary[] } | null;
          const matched = body?.courses?.find((course) => course.slug === slug);
          return matched ? { id: matched.id } : null;
        },
        listCourseSourceIds: async (courseId) => {
          const response = await httpFetch(`/api/courses/${encodeURIComponent(courseId)}/assets`, { cache: "no-store" });
          if (!response.ok) return [];
          const body = (await response.json().catch(() => null)) as {
            assets?: Array<{ assetType?: string; assetId?: string; purpose?: CourseSourcePurpose }>;
          } | null;
          return (body?.assets ?? [])
            .filter((row) => row.assetType === "source" && typeof row.assetId === "string")
            .map((row) => ({ assetId: row.assetId!, purpose: row.purpose ?? null }));
        },
        attachSource: async (courseId, sourceId, role, purpose) => {
          await purposeClient.add(courseId, sourceId, role, purpose);
        },
      });

      if (!mountedRef.current) return;

      if (outcome.courseId && outcome.succeededIds.length > 0) {
        broadcastCourseMaterialsChanged(outcome.courseId, outcome.succeededIds);
      }

      const failedById = new Map(outcome.failedItems.map((entry) => [entry.sourceId, entry.message]));
      const succeededSet = new Set(outcome.succeededIds);

      setPendingItems((current) =>
        current
          .filter((item) => !succeededSet.has(item.source.id))
          .map((item) =>
            failedById.has(item.source.id) ? { ...item, error: failedById.get(item.source.id) } : item,
          ),
      );

      if (outcome.failedItems.length === 0 && !outcome.courseError) {
        setBootstrapDraft(null);
        setTitleEdited(false);
        setCompletedCourseId(outcome.courseId);
        setClassifyOpen(false);
      } else {
        setBootstrapDraft(outcome.draft);
        setModalError(
          outcome.courseError ??
            `${outcome.succeededIds.length} 份已归入，${outcome.failedItems.length} 份未完成，可点击按钮继续重试（无需重新上传）。`,
        );
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  // Aggregate status metrics for the non-blocking floating capsule.
  const uploadingItems = queueItems.filter((item) => item.state === "idle" || item.state === "uploading");
  const failedItems = queueItems.filter((item) => item.state === "failed");
  const parsingItems = pendingItems.filter(
    (item) =>
      item.source.uploadState === "uploaded" &&
      (item.source.parseState === "queued" ||
        item.source.parseState === "running" ||
        item.source.parseState === "not_started"),
  );
  const averageUploadPercent = uploadingItems.length
    ? Math.round(
        uploadingItems.reduce((sum, item) => sum + (item.state === "uploading" ? item.progress : 0), 0) /
          uploadingItems.length,
      )
    : 0;

  const showCapsule =
    uploadingItems.length > 0 ||
    failedItems.length > 0 ||
    modalItems.length > 0 ||
    parsingItems.length > 0 ||
    Boolean(notice) ||
    Boolean(completedCourseId);

  const contextValue = useMemo<GlobalIntakeContextValue>(
    () => ({
      pendingItems,
      pendingForCourse,
      queueItems,
      uploadingCount: uploadingItems.length,
      parsingCount: parsingItems.length,
      failedCount: failedItems.length,
      pendingCount: pendingItems.length,
      intakeFiles,
      retryItem,
      dismissItem,
      removePendingItem,
      clearPendingItems,
      refreshPendingSources,
      openClassifyModal: () => setClassifyOpen(true),
      closeClassifyModal: () => setClassifyOpen(false),
    }),
    [
      pendingItems,
      pendingForCourse,
      queueItems,
      uploadingItems.length,
      parsingItems.length,
      failedItems.length,
      intakeFiles,
      retryItem,
      dismissItem,
      removePendingItem,
      clearPendingItems,
      refreshPendingSources,
    ],
  );

  return (
    <GlobalIntakeContext.Provider value={contextValue}>
      {children}

      {/* Full-screen glass drop overlay */}
      {draggingGlobal ? (
        <div
          aria-live="polite"
          data-global-drop-overlay="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-6 backdrop-blur-md transition-opacity duration-150 motion-reduce:transition-none"
        >
          <div className="flex max-w-md flex-col items-center gap-3 rounded-panel border-2 border-dashed border-accent bg-surface/90 px-8 py-10 text-center shadow-float">
            <span className="grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
              <Upload size={22} aria-hidden="true" />
            </span>
            <p className="text-base font-semibold text-text">
              {routeCourseId ? "松开即可上传到当前课程" : "松开即可上传到资料库"}
            </p>
            <p className="text-xs leading-5 text-text-2">
              {routeCourseId
                ? "原件会先安全保存，随后在课程页单行确认用途（教材 / 练习 / 真题隔离）。"
                : "原件会先安全保存，完成后可直接问 AI 或一键归入课程。"}
            </p>
          </div>
        </div>
      ) : null}

      {/* Lightweight batch classification / zero-form course bootstrap modal */}
      {classifyOpen && modalItems.length > 0 ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="整理刚上传的资料"
          data-global-intake-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/35 p-3 backdrop-blur-xs sm:items-center sm:p-6"
        >
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-line bg-surface shadow-float">
            <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-text">
                  已保存 {modalItems.length} 份资料 · 选一个去向
                </h2>
                <p className="mt-0.5 text-xs text-text-2">
                  原件已在资料库安全留存，可直接问 AI，或定性后归入课程。
                </p>
              </div>
              <button
                type="button"
                className={v3ui.iconSm}
                disabled={submitting}
                aria-label="关闭资料整理窗口"
                onClick={() => setClassifyOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
              {/* Destination mode segment */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="group" aria-label="归类方式" className={v3ui.segment}>
                  <button
                    type="button"
                    aria-pressed={classifyMode === "existing"}
                    disabled={submitting}
                    onClick={() => {
                      setClassifyMode("existing");
                      setModalError("");
                    }}
                    className={`${v3ui.segmentItem} ${classifyMode === "existing" ? "bg-surface font-medium text-text shadow-xs" : ""}`}
                  >
                    归入已有课程
                  </button>
                  <button
                    type="button"
                    aria-pressed={classifyMode === "new"}
                    disabled={submitting}
                    onClick={() => {
                      setClassifyMode("new");
                      setModalError("");
                    }}
                    className={`${v3ui.segmentItem} ${classifyMode === "new" ? "bg-surface font-medium text-text shadow-xs" : ""}`}
                  >
                    新建课程并归入
                  </button>
                </div>
                {modalItems[0] ? (
                  <button
                    type="button"
                    className={v3ui.chip}
                    onClick={() => askSourceWithAi(modalItems[0]!.source)}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    直接问 AI
                  </button>
                ) : null}
              </div>

              {/* Target course selector or zero-form course title input */}
              {classifyMode === "existing" ? (
                <div className="space-y-1.5">
                  <label htmlFor="global-intake-course-select" className="block text-xs font-medium text-text-2">
                    目标课程
                  </label>
                  {coursesLoading ? (
                    <p className="text-xs text-text-3" role="status">
                      正在读取课程列表…
                    </p>
                  ) : courses.length > 0 ? (
                    <select
                      id="global-intake-course-select"
                      aria-label="选择目标课程"
                      className={v3ui.input}
                      disabled={submitting}
                      value={selectedCourseId}
                      onChange={(event) => setSelectedCourseId(event.target.value)}
                    >
                      {courses.map((course) => (
                        <option key={course.id} value={course.id}>
                          {course.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface-2/60 px-3 py-2 text-xs text-text-2">
                      <span>还没有可用课程，可直接一键新建并归入。</span>
                      <button
                        type="button"
                        className={v3ui.secondary}
                        onClick={() => setClassifyMode("new")}
                      >
                        去新建课程
                      </button>
                    </div>
                  )}
                  {coursesError ? (
                    <p className="text-xs text-danger" role="alert">
                      {coursesError}
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="global-intake-new-course-title" className="block text-xs font-medium text-text-2">
                    新课程名称（已自动生成，可直接改）
                  </label>
                  <input
                    id="global-intake-new-course-title"
                    aria-label="新课程名称"
                    type="text"
                    maxLength={120}
                    disabled={submitting}
                    className={v3ui.input}
                    placeholder="例如：高等数学"
                    value={newCourseTitle}
                    onChange={(event) => {
                      setTitleEdited(true);
                      setNewCourseTitle(event.target.value);
                    }}
                  />
                </div>
              )}

              {/* Per-file single-row purpose pills */}
              <ul aria-label="待定性资料列表" className="divide-y divide-line rounded-tile border border-line bg-surface">
                {modalItems.map((item) => (
                  <li key={item.source.id} className="space-y-2 px-3 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <FileText size={14} aria-hidden="true" className="shrink-0 text-text-3" />
                        <span title={item.source.name} className="min-w-0 truncate text-xs font-medium text-text">
                          {item.source.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={sourceViewerHref(item.source.id, item.source.version)}
                          className={v3ui.quiet}
                          onClick={() => setClassifyOpen(false)}
                        >
                          <BookOpen size={13} aria-hidden="true" />
                          阅读
                        </Link>
                        <button
                          type="button"
                          className={v3ui.quiet}
                          onClick={() => askSourceWithAi(item.source)}
                        >
                          <Sparkles size={13} aria-hidden="true" />
                          问 AI
                        </button>
                      </div>
                    </div>

                    <div
                      role="radiogroup"
                      aria-label={`${item.source.name} 的用途`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {QUICK_PURPOSE_PILLS.map((pill) => {
                        const selected = item.purpose === pill.purpose;
                        return (
                          <button
                            key={pill.purpose}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={submitting}
                            title={pill.hint}
                            onClick={() => setItemPurpose(item.source.id, pill.purpose)}
                            className={
                              selected
                                ? pill.purpose === "mock_exam"
                                  ? "inline-flex min-h-8 items-center rounded-pill border border-warn bg-warn-soft px-2.5 text-xs font-medium text-warn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                                  : "inline-flex min-h-8 items-center rounded-pill border border-accent bg-accent-soft px-2.5 text-xs font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                                : "inline-flex min-h-8 items-center rounded-pill border border-line bg-surface-2/40 px-2.5 text-xs text-text-2 hover:border-accent/40 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                            }
                          >
                            {pill.label}
                          </button>
                        );
                      })}
                    </div>

                    {item.isExamLike ? (
                      <p className="text-xs text-warn">真题建议隔离，不进入教学图</p>
                    ) : null}
                    {item.error ? (
                      <p className="text-xs text-danger" role="alert">
                        {item.error}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>

              {modalError ? (
                <p className="rounded-ctl bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
                  {modalError}
                </p>
              ) : null}
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2/40 px-4 py-3 sm:px-5">
              <button
                type="button"
                className={v3ui.quiet}
                disabled={submitting}
                onClick={parkInLibrary}
              >
                暂存资料库
              </button>
              <button
                type="button"
                className={v3ui.primary}
                disabled={submitting || (classifyMode === "existing" && !selectedCourseId)}
                onClick={() => void handleConfirmBatch()}
              >
                {submitting ? (
                  <>
                    <LoaderCircle size={14} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                    处理中…
                  </>
                ) : classifyMode === "new" ? (
                  <>
                    <FolderPlus size={14} aria-hidden="true" />
                    {bootstrapDraft ? "重试未完成项" : "创建课程并归入"}
                  </>
                ) : (
                  <>
                    <FolderInput size={14} aria-hidden="true" />
                    {bootstrapDraft ? "重试未完成项" : "确认归入课程"}
                  </>
                )}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {/* Minimal non-blocking floating progress capsule */}
      {showCapsule ? (
        <aside
          aria-label="上传与整理状态"
          data-global-intake-capsule="true"
          className="fixed bottom-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2"
        >
          {capsuleExpanded ? (
            <div className="w-80 max-w-full rounded-panel border border-line bg-surface/95 p-3 shadow-float backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text">上传队列明细</span>
                <button
                  type="button"
                  className={v3ui.iconSm}
                  aria-label="收起上传队列"
                  onClick={() => setCapsuleExpanded(false)}
                >
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
              {notice ? (
                <div className="mb-2 flex items-start justify-between gap-2 rounded-ctl bg-danger-soft px-2.5 py-1.5 text-xs text-danger" role="alert">
                  <span className="min-w-0 flex-1 break-words">{notice}</span>
                  <button
                    type="button"
                    aria-label="关闭提示"
                    className="shrink-0 text-danger/80 hover:text-danger"
                    onClick={() => setNotice("")}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              ) : null}
              {queueItems.length > 0 ? (
                <ul className="max-h-48 space-y-1.5 overflow-y-auto" aria-label="全局上传任务">
                  {queueItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-ctl border border-line/70 bg-surface-2/40 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-text">{item.file.name}</p>
                        <p className="text-[11px] text-text-3">
                          {item.state === "uploading"
                            ? `上传中 ${item.progress}%`
                            : item.state === "idle"
                              ? "等待上传"
                              : item.state === "failed"
                                ? item.message ?? "上传未完成"
                                : item.source
                                  ? sourceStatusLabel(item.source)
                                  : "原件已保存"}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.state === "failed" ? (
                          <button
                            type="button"
                            className={v3ui.chip}
                            onClick={() => void retryItem(item.id)}
                          >
                            <RefreshCw size={12} aria-hidden="true" />
                            重试
                          </button>
                        ) : null}
                        {item.state === "saved" && item.source ? (
                          <button
                            type="button"
                            className={v3ui.chip}
                            onClick={() => askSourceWithAi(item.source!)}
                          >
                            问 AI
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className={v3ui.iconSm}
                          aria-label={`移除 ${item.file.name}`}
                          onClick={() => dismissItem(item.id)}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-pill border border-line bg-surface/95 px-3 py-1.5 text-xs text-text shadow-float backdrop-blur-md"
          >
            {uploadingItems.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
                <LoaderCircle size={14} aria-hidden="true" className="animate-spin text-accent motion-reduce:animate-none" />
                上传中 {averageUploadPercent}%
              </span>
            ) : failedItems.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-medium text-danger">
                  <AlertCircle size={14} aria-hidden="true" />
                  上传未完成
                </span>
                <button
                  type="button"
                  className={v3ui.chip}
                  onClick={() => {
                    const firstFailed = failedItems[0];
                    if (firstFailed) void retryItem(firstFailed.id);
                  }}
                >
                  重试
                </button>
              </>
            ) : notice ? (
              <>
                <span className="inline-flex max-w-60 items-center gap-1.5 truncate text-danger">
                  <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
                  {notice}
                </span>
                <button
                  type="button"
                  className={v3ui.iconSm}
                  aria-label="关闭上传提示"
                  onClick={() => setNotice("")}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </>
            ) : modalItems.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <FolderInput size={14} aria-hidden="true" className="text-accent" />
                  {modalItems.length} 份待定性归课
                </span>
                <button
                  type="button"
                  className={v3ui.chip}
                  onClick={() => setClassifyOpen(true)}
                >
                  去处理
                </button>
              </>
            ) : parsingItems.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-text-2">
                <LoaderCircle size={14} aria-hidden="true" className="animate-spin text-accent motion-reduce:animate-none" />
                解析中·可先读
              </span>
            ) : completedCourseId ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-success">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  已归入课程
                </span>
                <Link
                  href={`/opening/courses/${encodeURIComponent(completedCourseId)}`}
                  className={v3ui.chip}
                  onClick={() => setCompletedCourseId(null)}
                >
                  打开课程
                </Link>
                <button
                  type="button"
                  className={v3ui.iconSm}
                  aria-label="关闭归课提示"
                  onClick={() => setCompletedCourseId(null)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </>
            ) : null}

            {queueItems.length > 0 ? (
              <button
                type="button"
                className={v3ui.iconSm}
                aria-label={capsuleExpanded ? "收起上传明细" : "展开上传明细"}
                aria-expanded={capsuleExpanded}
                onClick={() => setCapsuleExpanded((value) => !value)}
              >
                {capsuleExpanded ? (
                  <ChevronDown size={14} aria-hidden="true" />
                ) : (
                  <ChevronUp size={14} aria-hidden="true" />
                )}
              </button>
            ) : null}
          </div>
        </aside>
      ) : null}
    </GlobalIntakeContext.Provider>
  );
}
