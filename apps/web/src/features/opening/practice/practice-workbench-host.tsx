"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, WifiOff } from "lucide-react";
import { useAppearancePreferences } from "../settings/appearance-preferences";
import { materialPracticeHref } from "../public-try/continuation";
import { GlobalCaptureOverlay } from "./global-capture-overlay";
import {
  buildKnowledgeGraphWithMaterials,
  defaultFocalNodeForSubject,
  findAtomById,
} from "./knowledge-atom-graph";
import type { StudioC408ProgramId } from "./studio-c408-programs";
import { COURSE_CATALOG, courseForSubject, isSubjectInScope, type CourseScope } from "./studio-course-scope";
import type { StudioGroundedSourceChunk } from "./studio-agent-service";
import {
  chunkUploadedMaterialText,
  createInitialStudioState,
  loadStudioWorkspaceState,
  saveStudioWorkspaceState,
  type PersistedMarginTrace,
  type StudioWorkspaceState,
} from "./studio-local-store";
import {
  computeChapterTallies,
  computeSubjectMasteryMap,
  createInitialLoopState,
  currentRetestHooks,
  getCoolingRetestHooks,
  getDueRetestHooks,
  getLocalDayKey,
  getPendingReviewCards,
  getReviewedTodayCount,
  hasActiveAssistLock,
  loadWorkbenchLoopState,
  markReviewCardCompleted,
  mergeRemoteMasteryIntoLoopState,
  recordActiveAssistLock,
  saveWorkbenchLoopState,
  type WorkbenchLoopState,
} from "./workbench-local-store";
import type { ProblemEnvelope, WorkbenchEntryMode, WorkbenchSubject } from "./workbench-contract";
import { dueBlindSlots, retestDiscipline, workbenchHeaders, workbenchUrl, type DueBlindSlot } from "./workbench-identity";
import { useSealedBlindRetest } from "./use-sealed-blind-retest";
import { SealedRetest } from "./sealed-retest";
import type { Math1CurriculumPayload } from "./math1-exam-types";
import { Cs408PracticeEntry, type Cs408DraftShape } from "./cs408/cs408-practice-entry";
import {
  MATH1_SPRINT_TABS,
  Math1SprintWorkspace,
  type Math1SprintTab,
  type Math1TopbarActions,
  type Math1TopbarSnapshot,
} from "./math1/math1-sprint-workspace";
import { TutorEntryMode } from "./math1/math1-tutor-reply";
import {
  buildContrastShareCopy,
  type ExamEstimatedScore,
} from "./exam-confidence-contrast";
import { SprintPassClimaxModal, type ClimaxGateState } from "./sprint-pass-climax-modal";
import { practiceDepth, selectPracticeDepth, useStudyDepthLevel } from "../assistant/depth-scale-control";
import {
  V19_ZOOM_STOPS,
  type ZoomLens,
  type CompanionPaneState,
  type CompanionToolTab,
  type LiveScratchSeed,
  type SprintTopbarBinding,
} from "./v19/stage-types";
import { StudioCommandPalette } from "./v19/studio-command-palette";
import { StudioCompanionRail } from "./v19/studio-companion-rail";
import { StudioStageContent } from "./v19/studio-stage-content";
import { UnifiedStudioShell } from "./v19/unified-studio-shell";
import { Math1ImportedRetests } from "./math1/math1-compiled-pack-panel";
import { useStudioDirector } from "./v19/use-studio-director";
import { useStudioStage } from "./v19/use-studio-stage";
import { useWorkbenchAttempt } from "./v19/use-workbench-attempt";
import { useWorkbenchDraft } from "./v19/use-workbench-draft";

export type PracticeView = ZoomLens | "closed-book" | "review";

export type PracticeWorkbenchHostProps = {
  entryMode: WorkbenchEntryMode;
  authEntry?: "/login" | "/register";
  initialLocale?: "zh" | "en";
  initialProblem?: ProblemEnvelope;
  initialView?: PracticeView;
  initialStageMode?: "study" | "sprint";
  initialCourseScope?: CourseScope;
  math1Curriculum?: Math1CurriculumPayload;
  liveModelReady?: boolean;
};

function initialZoomForView(view: PracticeView): number {
  const lens = view === "closed-book" || view === "review" ? "Z0_COMPASS" : view;
  return V19_ZOOM_STOPS.find(stop => stop.id === lens)!.snapZoom;
}

export function PracticeWorkbenchHost({
  entryMode,
  authEntry,
  initialLocale,
  initialProblem,
  initialView = "Z0_COMPASS",
  initialStageMode = "study",
  initialCourseScope = "all",
  math1Curriculum,
  liveModelReady = false,
}: PracticeWorkbenchHostProps) {
  const defaultCourse = COURSE_CATALOG[initialCourseScope === "cs408" ? "cs408" : "math"];
  const { resolvedTheme, updatePreferences } = useAppearancePreferences();
  const isDarkTheme = resolvedTheme === "dark";
  const sprintAvailable = Boolean(math1Curriculum);
  const [stageMode, setStageMode] = useState<"study" | "sprint">(
    initialStageMode === "study" ? "study" : "sprint",
  );
  const [level] = useStudyDepthLevel();
  const studyDepth = practiceDepth(level);
  const [math1HeaderSnap, setMath1HeaderSnap] = useState<Math1TopbarSnapshot>(() => ({
    activeTab: "diagnostic",
    activeAtomLabel: math1Curriculum?.atoms[0]
      ? `${math1Curriculum.atoms[0].id} · ${math1Curriculum.atoms[0].titleZh}`
      : "Math I 期末冲刺",
    correctCount: 0,
    pendingCount: 0,
  }));
  const math1ActionsRef = useRef<Math1TopbarActions | null>(null);

  const [loopState, setLoopState] = useState<WorkbenchLoopState>(createInitialLoopState);
  const [studioState, setStudioState] = useState<StudioWorkspaceState>(createInitialStudioState);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [companion, setCompanion] = useState<CompanionPaneState>({
    open: false,
    tab: "scratch",
    pinnedNodeId: null,
  });
  const [liveScratchSeed, setLiveScratchSeed] = useState<LiveScratchSeed | null>(null);
  const [zoomDir, setZoomDir] = useState<"in" | "out">("in");
  const prevZoomRef = useRef(initialZoomForView(initialView));
  const prevSyncedViewRef = useRef<PracticeView>(initialView);
  useEffect(() => {
    if (prevSyncedViewRef.current === initialView) return;
    prevSyncedViewRef.current = initialView;
    setStageMode("study");
  }, [initialView]);
  const [toast, setToast] = useState<string | null>(null);
  const [fastForward48h, setFastForward48h] = useState(false);
  const [photoBlindBusy, setPhotoBlindBusy] = useState(false);
  const [photoBlindError, setPhotoBlindError] = useState<string | null>(null);
  const [photoBlindUncertainties, setPhotoBlindUncertainties] = useState<readonly string[]>([]);
  const [estimatedScore, setEstimatedScore] = useState<ExamEstimatedScore | null>(null);
  const [climaxGate, setClimaxGate] = useState<ClimaxGateState | null>(null);
  const pendingPhotoRef = useRef<{ url: string; sha256: string; subjectHint: "math" | "cs408"; problemId: string; sessionToken?: string } | null>(null);
  const blindPhotoReqIdRef = useRef(0);
  const activeProblemIdRef = useRef<string | null>(initialProblem?.problemId ?? null);

  const loopStateRef = useRef(loopState);
  loopStateRef.current = loopState;
  const loopHydratedRef = useRef(false);
  const learnerKeyRef = useRef<string | null>(null);
  const exposedProblemIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const retestSaveFailed = useRef(false);
  useEffect(() => {
    if (retestSaveFailed.current) {
      retestSaveFailed.current = false;
      showToast("本机未能保存复测进度，刷新后可能丢失。请检查浏览器存储空间。");
    }
  }, [loopState, showToast]);

  const commitLoopUpdate = useCallback(
    (updater: (prev: WorkbenchLoopState) => WorkbenchLoopState, options?: { preserveExplicitReset?: boolean }) => {
      setLoopState(prev => {
        const next = updater(prev);
        loopStateRef.current = next;
        const saved = saveWorkbenchLoopState(next, options);
        retestSaveFailed.current = !saved && next.retestHooks !== prev.retestHooks && Boolean(next.retestHooks?.length);
        return next;
      });
    },
    [],
  );

  const commitStudioUpdate = useCallback((updater: (prev: StudioWorkspaceState) => StudioWorkspaceState) => {
    setStudioState(prev => {
      const next = updater(prev);
      saveStudioWorkspaceState(next);
      return next;
    });
  }, []);

  const knowledgeGraph = useMemo(
    () => buildKnowledgeGraphWithMaterials(studioState.uploadedMaterials),
    [studioState.uploadedMaterials],
  );

  const getNodeShortTitle = useCallback(
    (id: string) => findAtomById(knowledgeGraph, id).title.split("·")[0]?.trim() || id,
    [knowledgeGraph],
  );

  const dismissOverlayRef = useRef<() => { handled: boolean }>(() => ({ handled: false }));
  const exitClosedBookRef = useRef<() => void>(() => undefined);

  const [dueSlots, setDueSlots] = useState<readonly DueBlindSlot[]>([]);
  const [cs408Draft, setCs408Draft] = useState<Cs408DraftShape>();
  const blind = useSealedBlindRetest();
  const retestActive = Boolean(blind.boundary) || blind.opening;
  const stage = useStudioStage({
    suspended: retestActive,
    initialFocalNodeId: defaultFocalNodeForSubject(initialProblem?.subject),
    initialZoom: initialZoomForView(initialView),
    initialCourseScope,
    syncRouteKey: initialView,
    initialShutter:
      initialView === "closed-book"
        ? {
            mode: "CLOSED_BOOK",
            subject: initialProblem?.subject ?? defaultCourse.defaultSubject,
            problemId: initialProblem?.problemId ?? defaultCourse.defaultProblemId,
            originZoom: 0.72,
          }
        : { mode: "OPEN" },
    onDismissOverlays: () => dismissOverlayRef.current(),
    onRequestExitClosedBook: () => exitClosedBookRef.current(),
    getNodeShortTitle,
  });

  const focalNode = useMemo(
    () => findAtomById(knowledgeGraph, stage.focalNodeId),
    [knowledgeGraph, stage.focalNodeId],
  );

  const hydrateDraftRef = useRef<(env: ProblemEnvelope, snap?: { problemId: string; subject: WorkbenchSubject; draftMode: "paper" | "typed" | "fallback" | "ipad_ink"; typedSteps: readonly string[]; limitValue: string; cs408Claims: readonly ("mapped" | "unmapped" | "walk" | "hit" | "fault")[]; cs408TcpClaims?: readonly { cwnd: number; ssthresh: number; recovery: boolean }[]; updatedAt: number } | null) => void>(() => undefined);
  const clearDraftDirtyRef = useRef<() => void>(() => undefined);

  const attempt = useWorkbenchAttempt({
    initialProblem,
    fastForward48h,
    loopStateRef,
    learnerKeyRef,
    commitLoopUpdate,
    onHydrateDraft: (env, snap) => hydrateDraftRef.current(env, snap),
    onSyncFocalIfRequested: subject => stage.setFocalNodeId(defaultFocalNodeForSubject(subject)),
    onClearDraftDirty: () => clearDraftDirtyRef.current(),
    showToast,
  });

  const draft = useWorkbenchDraft({
    problem: attempt.problem,
    isDarkTheme,
    loopHydratedRef,
    commitLoopUpdate,
    onClearFinding: () => attempt.setFinding(null),
  });

  hydrateDraftRef.current = draft.hydrateForProblem;
  clearDraftDirtyRef.current = () => {
    draft.draftDirtyRef.current = false;
    draft.setRestoredDraftNotice(false);
  };
  dismissOverlayRef.current = () => {
    if (paletteOpen) {
      setPaletteOpen(false);
      return { handled: true };
    }
    if (captureOpen) {
      setCaptureOpen(false);
      return { handled: true };
    }
    if (attempt.cornerPeeling) {
      attempt.setCornerPeeling(false);
      return { handled: true };
    }
    if (companion.open) {
      setCompanion(prev => ({ ...prev, open: false }));
      return { handled: true };
    }
    return { handled: false };
  };

  // Track continuous optical depth direction (`in` vs `out`) for subtle compositor-only lens transition
  useEffect(() => {
    if (stage.zoom !== prevZoomRef.current) {
      setZoomDir(stage.zoom >= prevZoomRef.current ? "in" : "out");
      prevZoomRef.current = stage.zoom;
    }
  }, [stage.zoom]);

  // Invalidate any in-flight blind photo transcription if the learner switches problems mid-flight
  useEffect(() => {
    const nextPid = attempt.problem?.problemId ?? null;
    if (nextPid !== activeProblemIdRef.current) {
      activeProblemIdRef.current = nextPid;
      blindPhotoReqIdRef.current += 1;
      setPhotoBlindBusy(false);
      setPhotoBlindError(null);
      setPhotoBlindUncertainties([]);
      setEstimatedScore(null);
    }
  }, [attempt.problem?.problemId]);

  // Global ⌘K (palette) & ⌘\ (dockable Companion Rail) — both strictly disarmed in CLOSED_BOOK!
  useEffect(() => {
    if (retestActive) return;
    function onGlobalKey(e: KeyboardEvent) {
      if (stage.shutter.mode === "CLOSED_BOOK") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(v => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setCompanion(prev => ({ ...prev, open: !prev.open }));
      }
    }
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [retestActive, stage.shutter.mode]);

  // Hydrate persisted loop, studio state & cross-device ledger silently (never hijacks open-mode focal!)
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setFastForward48h(process.env.NODE_ENV !== "production" && search.get("devFastForward48h") === "1");
    const savedLoop = loadWorkbenchLoopState();
    for (const lockedPid of Object.keys(savedLoop.activeAssistLockByProblem ?? {})) {
      exposedProblemIdsRef.current.add(lockedPid);
    }
    loopStateRef.current = savedLoop;
    setLoopState(savedLoop);
    loopHydratedRef.current = true;
    setStudioState(loadStudioWorkspaceState());

    // Without a question in the link, the first server-rendered exercise is only a default.
    const pinned = initialView === "closed-book" && search.get("problem") === initialProblem?.problemId ? initialProblem : undefined;
    const scope = pinned ? courseForSubject(pinned.subject) : initialCourseScope;
    const courseDraft = scope === "all" ? undefined : savedLoop.courseDraftSnapshots?.[scope];
    const savedDraft = [courseDraft, savedLoop.draftSnapshot].find(snapshot =>
      snapshot && isSubjectInScope(snapshot.subject, scope) &&
      (!pinned || (snapshot.problemId === pinned.problemId && snapshot.subject === pinned.subject)),
    );
    const target = savedDraft ?? initialProblem;
    const problemId = target?.problemId ?? defaultCourse.defaultProblemId;
    const subject = target?.subject ?? defaultCourse.defaultSubject;
    const capped = savedDraft?.practiceOnly || hasActiveAssistLock(savedLoop, problemId);
    if (initialProblem && initialProblem.problemId === problemId && initialProblem.subject === subject && !capped) {
      draft.hydrateForProblem(initialProblem, savedDraft);
    } else {
      void attempt.loadProblem({
        subject,
        problemId,
        restoreSnapshot: savedDraft,
        preservePracticeCap: Boolean(capped),
        syncFocal: false,
      });
    }
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // One ledger read serves both the progress display and the actual retest receiver.
  useEffect(() => {
    const controller = new AbortController();
    void fetch(workbenchUrl("ledger"), { signal: controller.signal, cache: "no-store", headers: workbenchHeaders() })
      .then(async r => {
        if (!r.ok) return;
        const data = (await r.json()) as {
          learnerKey?: string;
          masteryByProblem?: Record<string, { subject: WorkbenchSubject; mark: "●" | "○"; updatedAt: number }>;
        };
        if (controller.signal.aborted) return;
        setDueSlots(dueBlindSlots(data));
        if (data.learnerKey) learnerKeyRef.current = data.learnerKey;
        if (data.masteryByProblem) {
          commitLoopUpdate(prev => mergeRemoteMasteryIntoLoopState(prev, data.masteryByProblem!));
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [blind.revision]);

  const syncServerClosedBook = useCallback(
    (payload: { active?: boolean; sessionToken?: string; problemId?: string; exposedProblemId?: string }) => {
      void fetch(workbenchUrl("studio"), {
        method: "POST",
        headers: workbenchHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ action: "set_closed_book_state", ...payload }),
      }).catch(() => undefined);
    },
    [],
  );

  const handleExposeExample = useCallback(
    (problemId: string) => {
      if (!problemId) return;
      exposedProblemIdsRef.current.add(problemId);
      commitLoopUpdate(prev => recordActiveAssistLock(prev, problemId, "hint"));
      syncServerClosedBook({ exposedProblemId: problemId });
    },
    [commitLoopUpdate, syncServerClosedBook],
  );

  const handleEnterClosedBook = useCallback(
    (subject: WorkbenchSubject, problemId?: string, extraExcludeIds?: readonly string[], capturedText?: string) => {
      setPaletteOpen(false);
      setCompanion(prev => (prev.open ? { ...prev, open: false } : prev));
      if (capturedText?.trim()) {
        const targetNodeId =
          focalNode.linkedSubject === subject ? focalNode.id : defaultFocalNodeForSubject(subject);
        stage.enterClosedBook(subject, undefined, targetNodeId);
        void attempt.loadProblem({
          subject,
          capturedText: capturedText.trim(),
          activateClosedBook: true,
          syncFocal: focalNode.linkedSubject !== subject,
        });
        return;
      }
      const mergedExclude = [...new Set([...(extraExcludeIds ?? []), ...exposedProblemIdsRef.current])];
      const safeProblemId = problemId && !exposedProblemIdsRef.current.has(problemId) ? problemId : undefined;
      const targetNodeId =
        focalNode.linkedSubject === subject ? focalNode.id : defaultFocalNodeForSubject(subject);
      const loop = loopStateRef.current;
      const retests = currentRetestHooks(loop);
      const reviewed = problemId && retests.find(h => h.subject === subject && !h.completedAt &&
        h.followUpProblemId === problemId && h.reviewedBeforeDue === problemId &&
        (fastForward48h || h.dueAt <= Date.now()));
      if (reviewed) {
        const excluded = new Set([
          reviewed.originalProblemId, reviewed.followUpProblemId, ...mergedExclude,
          ...retests.filter(h => !h.completedAt && h.subject === subject).map(h => h.followUpProblemId),
          ...Object.keys(loop.masteryByProblem).filter(id => loop.masteryByProblem[id]?.subject === subject),
        ]);
        stage.enterClosedBook(subject, undefined, targetNodeId);
        void attempt.loadProblem({
          subject, extraExcludeIds: [...excluded], activateClosedBook: true,
          syncFocal: focalNode.linkedSubject !== subject, replaceRetest: reviewed,
        });
        return;
      }
      stage.enterClosedBook(subject, safeProblemId, targetNodeId);
      const cid = subject.startsWith("cs408") ? "cs408" : "math";
      const savedCourseDraft = loopStateRef.current.courseDraftSnapshots?.[cid] ?? null;
      const excludedSet = new Set(mergedExclude);
      const shouldRestoreSaved = Boolean(
        !safeProblemId &&
          savedCourseDraft &&
          savedCourseDraft.subject === subject &&
          !excludedSet.has(savedCourseDraft.problemId),
      );
      const currentCollides = Boolean(attempt.problem && excludedSet.has(attempt.problem.problemId));
      if (
        !attempt.problem ||
        attempt.problem.subject !== subject ||
        currentCollides ||
        (safeProblemId && attempt.problem.problemId !== safeProblemId)
      ) {
        void attempt.loadProblem({
          subject,
          problemId: safeProblemId ?? (shouldRestoreSaved ? savedCourseDraft!.problemId : undefined),
          extraExcludeIds: mergedExclude.length > 0 ? mergedExclude : undefined,
          restoreSnapshot: shouldRestoreSaved ? savedCourseDraft : undefined,
          activateClosedBook: true,
          syncFocal: focalNode.linkedSubject !== subject,
        });
      } else {
        syncServerClosedBook({
          active: true,
          sessionToken: attempt.problem.sessionToken,
          problemId: attempt.problem.problemId,
        });
      }
    },
    [stage, attempt, focalNode.id, focalNode.linkedSubject, syncServerClosedBook, fastForward48h],
  );

  const handleExitClosedBook = useCallback(() => {
    attempt.setCornerPeeling(false);
    const unsolvedPid = attempt.finding?.kind === "valid" ? undefined : attempt.problem?.problemId;
    if (unsolvedPid) {
      exposedProblemIdsRef.current.add(unsolvedPid);
      commitLoopUpdate(prev => recordActiveAssistLock(prev, unsolvedPid, "hint"));
    }
    syncServerClosedBook({
      active: false,
      exposedProblemId: unsolvedPid,
    });
    stage.exitClosedBook();
  }, [attempt, stage, commitLoopUpdate, syncServerClosedBook]);

  exitClosedBookRef.current = handleExitClosedBook;

  const handleCompareNodes = useCallback(
    (leftNodeId: string, rightNodeId: string) => {
      if (leftNodeId === rightNodeId) return;
      stage.bumpStageRev();
      stage.setSplit({
        kind: "COMPARE_NODES",
        leftNodeId,
        rightNodeId,
        compareAxis: "核心前提、易错点与互动演示并排对比",
      });
    },
    [stage],
  );

  const openCompanionTab = useCallback(
    (tab: CompanionToolTab) => {
      if (stage.shutter.mode === "CLOSED_BOOK") return;
      setCompanion(prev => ({ ...prev, open: true, tab }));
    },
    [stage.shutter.mode],
  );

  const handleOpenVmScratch = useCallback(
    (programId: StudioC408ProgramId, focusNodeId?: string) => {
      if (stage.shutter.mode === "CLOSED_BOOK") return;
      if (focusNodeId) {
        stage.userSelectFocal(focusNodeId, 0.72);
      }
      setLiveScratchSeed({
        mode: "c408_vm",
        programId,
        seedRev: Date.now(),
      });
      setCompanion(prev => ({ ...prev, open: true, tab: "scratch" }));
    },
    [stage],
  );

  const handleCarryScratchToStudy = useCallback(
    (seed: LiveScratchSeed) => {
      setLiveScratchSeed(seed);
      stage.userSelectFocal(focalNode.id, 0.72);
      setCompanion(prev => ({ ...prev, open: true, tab: "scratch" }));
    },
    [stage, focalNode.id],
  );

  const handleSendSelectionToScratch = useCallback(
    (selectedText: string) => {
      const eq = selectedText.match(/([0-9xX()+\-*^/\s]{3,42})\s*(?:==|=)\s*([0-9xX()+\-*^/\s]{1,42})/);
      if (eq) {
        setLiveScratchSeed({
          mode: "math_chain",
          expressions: [eq[1]!.trim(), eq[2]!.trim()],
          excludePoint: true,
          seedRev: Date.now(),
        });
      } else if (focalNode.courseId === "cs408") {
        setLiveScratchSeed({
          mode: "c408_vm",
          programId: focalNode.c408ProgramId ?? "pointer_alias",
          seedRev: Date.now(),
        });
      } else {
        setLiveScratchSeed({
          mode: "math_chain",
          expressions: [selectedText.slice(0, 60), ""],
          excludePoint: true,
          seedRev: Date.now(),
        });
      }
      setCompanion(prev => ({ ...prev, open: true, tab: "scratch" }));
    },
    [focalNode.courseId, focalNode.c408ProgramId],
  );

  const handleAddNote = useCallback(
    (cue: string, body: string, sourceLabel: string) => {
      commitStudioUpdate(prev => ({
        ...prev,
        notes: [
          {
            id: `note-${Date.now()}`,
            courseId: focalNode.courseId,
            author: "human" as const,
            cue,
            body,
            sourceLabel,
            updatedAt: Date.now(),
          },
          ...prev.notes,
        ].slice(0, 80),
      }));
      if (typeof window !== "undefined" && window.innerWidth >= 1024 && stage.shutter.mode !== "CLOSED_BOOK") {
        setCompanion(prev => ({ ...prev, open: true, tab: "notes" }));
      }
      showToast("已同步到活工作舱「手记」");
    },
    [commitStudioUpdate, focalNode.courseId, stage.shutter.mode, showToast],
  );

  const handleQuickCompare = useCallback(() => {
    const neighborEdge = knowledgeGraph.edges.find(e => e.from === focalNode.id || e.to === focalNode.id);
    const partnerId = neighborEdge
      ? neighborEdge.from === focalNode.id
        ? neighborEdge.to
        : neighborEdge.from
      : focalNode.courseId === "cs408"
        ? "408.os.tlb_lru"
        : "math.calc.lhopital";
    handleCompareNodes(focalNode.id, partnerId === focalNode.id ? "math.calc.lhopital" : partnerId);
  }, [knowledgeGraph.edges, focalNode.id, focalNode.courseId, handleCompareNodes]);

  const appendMarginTrace = useCallback(
    (trace: PersistedMarginTrace) => {
      commitStudioUpdate(prev => ({
        ...prev,
        marginTraces: [
          trace,
          ...prev.marginTraces.filter(t => t.id !== trace.id).map(t => ({ ...t, expanded: false })),
        ].slice(0, 18),
      }));
    },
    [commitStudioUpdate],
  );

  const groundedSources = useMemo<StudioGroundedSourceChunk[]>(() => {
    // Only send actual user-uploaded handout chunks; server merges built-in OpenStax/OSTEP/RFC textbooks as origin: "textbook"!
    const out: StudioGroundedSourceChunk[] = [];
    for (const mat of studioState.uploadedMaterials) {
      if (!mat.enabled) continue;
      if (stage.courseScope !== "all" && mat.courseId !== stage.courseScope) continue;
      for (const ch of mat.chunks) {
        if (out.length >= 12) break;
        out.push({ title: mat.title, heading: ch.heading, text: ch.text, origin: "uploaded" });
      }
    }
    return out;
  }, [studioState.uploadedMaterials, stage.courseScope]);

  const stageMutators = useMemo(
    () => ({
      setSplit: stage.setSplit,
      setFocalNodeId: stage.setFocalNodeId,
      setZoom: stage.setZoom,
      setHighlightedRefId: stage.setHighlightedRefId,
      setProbeOverride: stage.setProbeOverride,
      setMicroVeilActive: stage.setMicroVeilActive,
      enterClosedBook: handleEnterClosedBook,
      appendMarginTrace,
    }),
    [
      stage.setSplit,
      stage.setFocalNodeId,
      stage.setZoom,
      stage.setHighlightedRefId,
      stage.setProbeOverride,
      stage.setMicroVeilActive,
      handleEnterClosedBook,
      appendMarginTrace,
    ],
  );

  const director = useStudioDirector({
    shutter: stage.shutter,
    activeLens: stage.lens,
    focalNode,
    activeSessionToken: attempt.problem?.sessionToken,
    groundedSources,
    stageRevRef: stage.stageRevRef,
    getClosedBookClaimedExpr: () =>
      attempt.problem &&
      attempt.problem.subject.startsWith("math_") &&
      (draft.draftMode === "typed" || draft.ipadInkMode)
        ? draft.typedSteps.filter(s => s.trim()).slice(-1)[0]
        : undefined,
    askClosedBookCompanion: attempt.askClosedBookCompanion,
    stageMutators,
  });

  const tallies = useMemo(() => computeChapterTallies(loopState), [loopState]);
  const solidCount = tallies.mathSolidDelta + tallies.cs408SolidDelta;
  const practicedCount = tallies.mathPracticeDelta + tallies.cs408PracticeDelta;
  const subjectMasteryMap = useMemo(() => computeSubjectMasteryMap(loopState), [loopState]);
  const pendingReviewCards = useMemo(() => getPendingReviewCards(loopState), [loopState]);
  const reviewedTodayCount = useMemo(
    () => (loopHydratedRef.current ? getReviewedTodayCount(loopState) : 0),
    [loopState],
  );
  const [reviewClock, setReviewClock] = useState(Date.now);
  const { dueRetestHooks, nextRetest } = useMemo(() => {
    const now = Math.max(reviewClock, Date.now());
    const inCourse = (hook: { subject: WorkbenchSubject }) =>
      isSubjectInScope(hook.subject, stage.courseScope);
    const byDueTime = (a: { dueAt: number }, b: { dueAt: number }) => a.dueAt - b.dueAt;
    return {
      dueRetestHooks: getDueRetestHooks(loopState, now, fastForward48h).filter(inCourse).sort(byDueTime),
      nextRetest: getCoolingRetestHooks(loopState, now, fastForward48h).filter(inCourse).sort(byDueTime)[0],
    };
  }, [loopState, reviewClock, fastForward48h, stage.courseScope]);
  const nextRetestAt = nextRetest?.dueAt;

  useEffect(() => {
    if (nextRetestAt === undefined) return;
    const refresh = () => setReviewClock(Date.now());
    const delay = Math.min(2_147_483_647, Math.max(0, nextRetestAt - Date.now()));
    const timer = window.setTimeout(refresh, delay);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [nextRetestAt, reviewClock]);
  const excludeDrillProblemIds = useMemo(
    () => [
      ...(attempt.problem ? [attempt.problem.problemId] : []),
      ...(loopState.retestHooks ?? []).map(h => h.followUpProblemId),
    ],
    [attempt.problem, loopState.retestHooks],
  );

  const triggerVerify = useCallback(
    (override?: { isOcrMetadataEdit?: boolean; signOverride?: "-" | "+" }) => {
      void attempt.runServerVerify({
        draftMode: draft.draftMode,
        ipadInkMode: draft.ipadInkMode,
        ocrSign: draft.ocrSign,
        customPhotoHash: draft.customPhoto?.firstRead?.image ?? draft.customPhoto?.sha256,
        firstRead: draft.customPhoto?.firstRead,
        steps: draft.typedSteps,
        limitValue: draft.limitValue,
        cs408Claims: draft.cs408Claims,
        cs408TcpClaims: draft.cs408TcpClaims,
        ...override,
      });
    },
    [attempt, draft],
  );

  const handleChangeCourseScope = useCallback(
    (scope: CourseScope) => {
      stage.bumpStageRev();
      stage.setCourseScope(scope);
      if (scope === "cs408" && focalNode.courseId !== "cs408") stage.setFocalNodeId("408.os.belady");
      if (scope === "math" && focalNode.courseId !== "math") stage.setFocalNodeId("math.calc.punctured");
      // Actually restore per-course isolated draft when switching courses inside closed-book!
      if (stage.shutter.mode === "CLOSED_BOOK" && scope !== "all") {
        const snap = loopStateRef.current.courseDraftSnapshots?.[scope];
        if (snap) {
          void attempt.loadProblem({
            subject: snap.subject,
            problemId: snap.problemId,
            restoreSnapshot: snap,
            syncFocal: true,
          });
        } else {
          const nextSubj: WorkbenchSubject = scope === "cs408" ? "cs408_pages" : "math_lf1";
          void attempt.loadProblem({ subject: nextSubj, syncFocal: true });
        }
      }
    },
    [stage, focalNode.courseId, attempt],
  );

  const parkDoubt = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      commitStudioUpdate(prev => ({
        ...prev,
        parkedQuestions: [
          {
            id: `doubt-${Date.now()}`,
            courseId: focalNode.courseId,
            text: clean,
            contextLabel: focalNode.title.slice(0, 18),
            resolved: false,
            createdAt: Date.now(),
          },
          ...prev.parkedQuestions,
        ].slice(0, 40),
      }));
      showToast("已暂存本课疑问，不打断当前学习");
    },
    [commitStudioUpdate, focalNode.courseId, focalNode.title, showToast],
  );

  const courseNotes = useMemo(
    () => studioState.notes.filter(n => stage.courseScope === "all" || n.courseId === stage.courseScope),
    [studioState.notes, stage.courseScope],
  );
  const courseDoubts = useMemo(
    () => studioState.parkedQuestions.filter(q => stage.courseScope === "all" || q.courseId === stage.courseScope),
    [studioState.parkedQuestions, stage.courseScope],
  );
  const courseMaterials = useMemo(
    () => studioState.uploadedMaterials.filter(m => stage.courseScope === "all" || m.courseId === stage.courseScope),
    [studioState.uploadedMaterials, stage.courseScope],
  );

  const systemStrip =
    attempt.isOffline || attempt.systemError ? (
      <div
        role="status"
        data-testid="single-system-strip"
        className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-ui sm:px-8 ${
          attempt.isOffline ? "bg-offline-soft text-offline" : "bg-sys-error-soft text-sys-error"
        }`}
      >
        <span className="inline-flex items-center gap-2 font-medium">
          {attempt.isOffline ? <WifiOff size={15} aria-hidden="true" /> : <AlertCircle size={15} aria-hidden="true" />}
          <span>{attempt.systemError ?? "当前处于离线状态，草稿已保留在本机。"}</span>
        </span>
        <button
          type="button"
          data-testid="retry-workbench-btn"
          onClick={() => (attempt.lastFailedAction === "verify" ? triggerVerify() : void attempt.retryLastLoad())}
          className="min-h-11 rounded-pill bg-ink px-3.5 py-1 text-cap font-semibold text-on-ink"
        >
          {attempt.lastFailedAction === "verify" ? "重试核对" : "重新加载题目"}
        </button>
      </div>
    ) : null;

  const sprintHeader: SprintTopbarBinding | undefined = useMemo(() => {
    if (stageMode !== "sprint") return undefined;
    if (stage.courseScope === "cs408" || !math1Curriculum) {
      return {
        disciplineLabel: "计算机 408 · 考前冲刺",
        focalLabel: "408 两级页表与结构精练",
        tabs: [],
        activeTabId: "",
        onSelectTab: () => undefined,
        extraActions: [
          ...(math1Curriculum
            ? [{ id: "switch-math", label: "切到高数一期末冲刺", onClick: () => handleChangeCourseScope("math") }]
            : []),
          { id: "back-studio", label: "返回深学工作台", onClick: () => setStageMode("study") },
        ],
      };
    }
    return {
      disciplineLabel: "Math I 期末冲刺",
      focalLabel: math1HeaderSnap.activeAtomLabel,
      tabs: MATH1_SPRINT_TABS,
      activeTabId: math1HeaderSnap.activeTab,
      onSelectTab: tabId => {
        math1ActionsRef.current?.selectTab(tabId as Math1SprintTab);
      },
      progressLabel: `算对 ${math1HeaderSnap.correctCount} · 待复核 ${math1HeaderSnap.pendingCount}`,
      progressTitle: "本次 Math I 冲刺算对与待复核进度",
      extraActions: [
        { id: "sync", label: "云端同步进度", onClick: () => math1ActionsRef.current?.openSync() },
        { id: "adapter", label: initialLocale === "en" ? "Import questions" : "导入自己的题", href: materialPracticeHref(initialLocale ?? "zh", entryMode !== "try") },
        { id: "switch-cs408", label: "切到计算机 408 精练", onClick: () => handleChangeCourseScope("cs408") },
        { id: "back-studio", label: "返回深学工作台", onClick: () => setStageMode("study") },
      ],
    };
  }, [entryMode, initialLocale, stageMode, stage.courseScope, math1Curriculum, math1HeaderSnap, handleChangeCourseScope]);

  const sprintDiscipline = stage.courseScope === "cs408" || !math1Curriculum ? "cs408" : "math1";
  const due = dueSlots.filter(slot => retestDiscipline(slot.family) === sprintDiscipline);
  const firstDue = due[0];
  if (blind.opening) return <p className="p-5 text-sm text-text-2" role="status">正在准备闭卷复测…</p>;
  if (blind.boundary && blind.family) {
    const cs = retestDiscipline(blind.family) === "cs408";
    return <SealedRetest boundary={blind.boundary} family={blind.family}
      e1={cs ? tallies.cs408PracticeDelta : tallies.mathPracticeDelta}
      e2={cs ? tallies.cs408SolidDelta : tallies.mathSolidDelta}
      onLeave={blind.leave} onSubmit={async command => {
        const result = await blind.submit(command);
        if (result.kind === "committed") setDueSlots([]);
        return result;
      }} />;
  }

  return (
    <>
      <UnifiedStudioShell
        entryMode={entryMode}
        authEntry={authEntry}
        embedded={entryMode !== "try"}
        tryLocale={initialLocale}
        isDarkTheme={isDarkTheme}
        onToggleTheme={() => updatePreferences({ theme: isDarkTheme ? "light" : "dark" })}
        courseScope={stage.courseScope}
        onChangeCourseScope={handleChangeCourseScope}
        focal={focalNode}
        zoom={stage.zoom}
        lens={stage.lens}
        stageRev={stage.stageRev}
        shutter={stage.shutter}
        activeSessionToken={attempt.problem?.sessionToken}
        solidCount={solidCount}
        practicedCount={practicedCount}
        directorSubtitle={director.directorSubtitle}
        directorBusy={director.directorBusy}
        systemStrip={systemStrip}
        onUserSetZoom={z => {
          setStageMode("study");
          stage.userSetZoom(z);
          if (z >= 0.56 && z < 0.68) selectPracticeDepth("shallow");
          else if (z >= 0.68 && z < 0.84 && studyDepth === "shallow") selectPracticeDepth("standard");
        }}
        onEnterClosedBook={(subj, pid) => {
          setStageMode("study");
          handleEnterClosedBook(subj, pid);
        }}
        onExitClosedBook={handleExitClosedBook}
        onOpenMicroCheck={() => {
          setStageMode("study");
          stage.userSelectFocal(focalNode.id, Math.max(stage.zoom, 0.72));
          stage.setMicroVeilActive(true);
        }}
        sprintMode={stageMode === "sprint"}
        sprintHeader={sprintHeader}
        onToggleSprint={
          sprintAvailable || stageMode === "sprint"
            ? () => setStageMode(prev => (prev === "sprint" ? "study" : "sprint"))
            : undefined
        }
        onOpenCapture={() => setCaptureOpen(true)}
        onOpenCommandPalette={() => {
          if (stage.shutter.mode !== "CLOSED_BOOK") setPaletteOpen(true);
        }}
        onDirectorSubmit={p => void director.handleDirectorSubmit(p)}
        companionOpen={companion.open}
        companionBadgeCount={courseNotes.length + courseDoubts.filter(q => !q.resolved).length}
        onToggleCompanion={() => {
          if (stage.shutter.mode !== "CLOSED_BOOK") {
            setCompanion(prev => ({ ...prev, open: !prev.open }));
          }
        }}
        onOpenVmScratch={progId => handleOpenVmScratch(progId)}
        onQuickCompare={handleQuickCompare}
        onOpenScratchWithExpr={(left, right) => {
          setLiveScratchSeed({
            mode: "math_chain",
            expressions: [left, right],
            excludePoint: true,
            seedRev: Date.now(),
          });
          openCompanionTab("scratch");
        }}
        companionSlot={
          <StudioCompanionRail
            open={companion.open}
            tab={companion.tab}
            pinnedNodeId={companion.pinnedNodeId}
            activeLens={stage.lens}
            focalNodeId={focalNode.id}
            activeSessionToken={attempt.problem?.sessionToken}
            graph={knowledgeGraph}
            scratchSeed={liveScratchSeed}
            notes={courseNotes}
            parkedQuestions={courseDoubts}
            uploadedMaterials={courseMaterials}
            onClose={() => setCompanion(prev => ({ ...prev, open: false }))}
            onChangeTab={tab => setCompanion(prev => ({ ...prev, tab }))}
            onTogglePinNode={nodeId => setCompanion(prev => ({ ...prev, pinnedNodeId: nodeId }))}
            onAddNote={handleAddNote}
            onResolveDoubt={id =>
              commitStudioUpdate(prev => ({
                ...prev,
                parkedQuestions: prev.parkedQuestions.map(q => (q.id === id ? { ...q, resolved: !q.resolved } : q)),
              }))
            }
            onJumpToSource={nodeId => stage.userSelectFocal(nodeId, 0.95)}
          />
        }
      >
        {stageMode === "study" && stage.shutter.mode !== "CLOSED_BOOK" && stage.courseScope !== "cs408" && (
          <Math1ImportedRetests locale={initialLocale} />
        )}
        {stageMode === "sprint" && stage.shutter.mode !== "CLOSED_BOOK" ? (
          <div data-testid="unified-sprint-surface">
            {blind.message ? <p role="status" className="px-4 py-2 text-sm text-text">{blind.message}</p> : null}
            {firstDue ? <div role="status" data-testid={`${sprintDiscipline}-due-blind-retest-bar`}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-line-hair bg-studio-well px-4 py-2 text-xs text-text">
              <span>{sprintDiscipline === "cs408" ? "408" : "高数"}有 {due.length} 道变式题已到复测时间。独立做对后会更新掌握记录。</span>
              <button type="button" className="min-h-11 rounded-md bg-studio-pine px-3 text-xs font-semibold text-studio-on-pine"
                onClick={() => void blind.start(firstDue)}>开启闭卷复测</button>
            </div> : null}
            {stage.courseScope === "cs408" || !math1Curriculum ? (
              <Cs408PracticeEntry initialSurface="sprint_exam" initialDraft={cs408Draft} onDraftChange={setCs408Draft} initialE2={tallies.cs408SolidDelta} />
            ) : (
              <TutorEntryMode.Provider value={entryMode}>
                <Math1SprintWorkspace
                  embedded
                  initialCurriculum={math1Curriculum}
                  liveModelReady={liveModelReady}
                  studyDepth={studyDepth}
                  onChangeStudyDepth={selectPracticeDepth}
                  onTopbarSnapshot={setMath1HeaderSnap}
                  topbarActionsRef={math1ActionsRef}
                  onSwitchToV22Studio={() => setStageMode("study")}
                />
              </TutorEntryMode.Provider>
            )}
          </div>
        ) : (
        <StudioStageContent
          shutter={stage.shutter}
          split={stage.split}
          lens={stage.lens}
          zoom={stage.zoom}
          studyDepth={studyDepth}
          zoomDir={zoomDir}
          graph={knowledgeGraph}
          courseScope={stage.courseScope}
          focalNode={focalNode}
          highlightedRefId={stage.highlightedRefId}
          microVeilActive={stage.microVeilActive}
          probeOverride={stage.probeOverride}
          solidCount={solidCount}
          practicedCount={practicedCount}
          subjectMasteryMap={subjectMasteryMap}
          pendingReviewCards={pendingReviewCards}
          dueRetestHooks={dueRetestHooks}
          nextRetest={nextRetest}
          dailyCap={loopState.dailyCap}
          reviewedTodayCount={reviewedTodayCount}
          parkedQuestions={studioState.parkedQuestions}
          trail={stage.trail}
          missionAnchorNodeId={stage.missionAnchorNodeId}
          initialReviewExpanded={initialView === "review"}
          excludeDrillProblemIds={excludeDrillProblemIds}
          lastErrorSignature={attempt.lastErrorSignature}
          marginTraces={studioState.marginTraces}
          courseNotes={courseNotes}
          courseMaterials={courseMaterials}
          groundedSources={groundedSources}
          attempt={attempt}
          draft={{
            ...draft,
            photoBlindBusy,
            photoBlindError,
            photoBlindUncertainties,
            estimatedScore,
          }}
          captureOpen={captureOpen}
          closedActions={{
            onSelectEstimatedScore: setEstimatedScore,
            onManualPhoto: finishPhotoByHand,
            onRetryBlindPhoto: () => {
              const pending = pendingPhotoRef.current;
              if (pending && pending.problemId === activeProblemIdRef.current) {
                void runBlindPhotoTranscription(pending);
              }
            },
            onChangeDraftMode: (mode, ipad) => { finishPhotoByHand(); draft.changeDraftMode(mode, ipad); },
            onToggleLeftHand: draft.toggleLeftHand,
            onExitIpad: () => draft.setIpadInkMode(false),
            onToggleOcrStrip: draft.toggleOcrStrip,
            onPickOcrGlyph: g => {
              const next = g === "+" ? "+" : "-";
              draft.setOcrSign(next);
              if (attempt.finding) triggerVerify({ isOcrMetadataEdit: true, signOverride: next });
            },
            onReportMisaligned: () => draft.setDraftMode("fallback"),
            onToggleComparePhoto: draft.toggleComparePhoto,
            onUndo: draft.undo,
            onRedo: draft.redo,
            onChangeStep: (index, value) => { finishPhotoByHand(); draft.changeStep(index, value); },
            onInsertStepAfter: draft.insertStepAfter,
            onRemoveStep: draft.removeStep,
            onAddStep: () => { finishPhotoByHand(); draft.addStep(); },
            onChangeLimitValue: value => { finishPhotoByHand(); draft.changeLimitValue(value); },
            onApplyPreset: preset => attempt.problem && draft.syncTypedPresetForProblem(attempt.problem, preset),
            onChangeCs408Claim: (index, value) => { finishPhotoByHand(); draft.changeCs408Claim(index, value); },
            onChangeCs408TcpClaim: (index, value) => { finishPhotoByHand(); draft.changeCs408TcpClaim(index, value); },
            onCs408TcpValidationChange: draft.setCs408TcpInvalid,
            onSubmitVerify: () => triggerVerify(),
            onRequestHint: (noIdea, full) => void attempt.handleRequestHint(noIdea, full),
            onConfirmPeel: attempt.handleConfirmPeel,
            onClosePeel: attempt.handleClosePeel,
            onLockSampleDemo: () => attempt.lockSampleDemo(),
            onAskCompanion: p => void director.handleDirectorSubmit(p),
            onSwitchProblem: (subj, pid, quickCheck) => {
              // A family shortcut is ordinary practice. Keep its default variant blind for a pending retest.
              const reserved = loopState.retestHooks?.some(h => !h.completedAt && h.subject === subj && h.followUpProblemId === pid);
              void attempt.loadProblem({ subject: subj, problemId: reserved ? undefined : pid, syncFocal: true,
                quickCheck, extraExcludeIds: quickCheck && attempt.problem ? [attempt.problem.problemId] : undefined });
            },
            onParkDoubt: parkDoubt,
          }}
          onExitCompare={() => {
            stage.bumpStageRev();
            stage.setSplit({ kind: "NONE" });
          }}
          onCompareNodes={handleCompareNodes}
          onOpenCompanion={openCompanionTab}
          onOpenVmScratch={progId => handleOpenVmScratch(progId)}
          onSendSelectionToScratch={handleSendSelectionToScratch}
          onCarryScratchToStudy={handleCarryScratchToStudy}
          onAskDirector={p => void director.handleDirectorSubmit(p)}
          onParkDoubt={parkDoubt}
          onExposeExample={handleExposeExample}
          onAddMaterial={(title, rawText, kind) => {
            const chunks = chunkUploadedMaterialText(title, rawText);
            if (chunks.length === 0) return;
            commitStudioUpdate(prev => ({
              ...prev,
              uploadedMaterials: [
                {
                  id: `mat-${Date.now()}`,
                  courseId: focalNode.courseId,
                  title,
                  kind,
                  chunks,
                  enabled: true,
                  createdAt: Date.now(),
                },
                ...prev.uploadedMaterials,
              ].slice(0, 12),
            }));
            showToast("已保存到本课原书库，可随时搜索和划词定位");
          }}
          onToggleMaterial={id =>
            commitStudioUpdate(prev => ({
              ...prev,
              uploadedMaterials: prev.uploadedMaterials.map(m => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
            }))
          }
          onDeleteMaterial={id =>
            commitStudioUpdate(prev => ({
              ...prev,
              uploadedMaterials: prev.uploadedMaterials.filter(m => m.id !== id),
            }))
          }
          onAddNote={handleAddNote}
          onChangeStudyDepth={selectPracticeDepth}
          onToggleMicroVeil={stage.setMicroVeilActive}
          onToggleTraceExpanded={id =>
            commitStudioUpdate(prev => ({
              ...prev,
              marginTraces: prev.marginTraces.map(t => (t.id === id ? { ...t, expanded: !t.expanded } : t)),
            }))
          }
          onAddMarginStamp={summary => {
            appendMarginTrace({
              id: `micro-${Date.now()}`,
              nodeId: focalNode.id,
              courseId: focalNode.courseId,
              kind: "micro_verified",
              title: "已随堂自测通过",
              body: summary,
              verifiedByRules: true,
              expanded: false,
              createdAt: Date.now(),
            });
            showToast("随堂自测通过，已记到本节学习记录");
          }}
          onSelectFocal={stage.userSelectFocal}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          onEnterClosedBook={handleEnterClosedBook}
          onOpenCapture={() => setCaptureOpen(true)}
          onCompleteReviewCard={id => commitLoopUpdate(prev => markReviewCardCompleted(prev, id))}
          onResetReview={() =>
            commitLoopUpdate(
              prev => ({ ...prev, reviewDayKey: getLocalDayKey(), reviewedTodayIds: [], completedReviewIds: [] }),
              { preserveExplicitReset: true },
            )
          }
          onApplyDailyCap={cap => {
            commitLoopUpdate(prev => ({ ...prev, dailyCap: Math.max(2, Math.min(5, cap)) }));
            handleEnterClosedBook(focalNode.linkedSubject, focalNode.linkedProblemId);
          }}
          onResolveDoubt={id =>
            commitStudioUpdate(prev => ({
              ...prev,
              parkedQuestions: prev.parkedQuestions.map(q => (q.id === id ? { ...q, resolved: !q.resolved } : q)),
            }))
          }
        />
        )}
      </UnifiedStudioShell>

      <StudioCommandPalette
        open={paletteOpen && stage.shutter.mode !== "CLOSED_BOOK"}
        graph={knowledgeGraph}
        focalNodeId={focalNode.id}
        courseScope={stage.courseScope}
        subjectMasteryMap={subjectMasteryMap}
        uploadedMaterials={studioState.uploadedMaterials}
        onClose={() => setPaletteOpen(false)}
        onSelectFocal={(id, z) => stage.userSelectFocal(id, z)}
        onCompareNodes={handleCompareNodes}
        onEnterClosedBook={handleEnterClosedBook}
        onOpenVmScratch={(nodeId, progId) => handleOpenVmScratch(progId, nodeId)}
        onChangeCourseScope={handleChangeCourseScope}
      />

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="v19-elevated fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-pill px-4 py-1.5 text-cap font-medium text-text"
        >
          {toast}
        </div>
      ) : null}

      <GlobalCaptureOverlay
        open={captureOpen}
        currentProblem={stage.shutter.mode === "CLOSED_BOOK" ? attempt.problem : null}
        onClose={() => setCaptureOpen(false)}
        onCommitCapture={({ capturedText, customImageUrl, customImageWidth, customImageHeight, photoSha256 }) => {
          setCaptureOpen(false);
          // A photo taken inside a paper belongs to the open problem, which
          // may be a different variant from the one linked by the topic map.
          const current = customImageUrl && !capturedText && stage.shutter.mode === "CLOSED_BOOK"
            ? attempt.problem : null;
          const inheritedSubject: WorkbenchSubject = current?.subject ?? (
            stage.courseScope === "cs408" && !focalNode.linkedSubject.startsWith("cs408")
              ? "cs408_pages"
              : stage.courseScope === "math" && !focalNode.linkedSubject.startsWith("math_")
                ? "math_lf1"
                : focalNode.linkedSubject);
          const inheritedProblemId = current?.problemId ??
            (inheritedSubject === focalNode.linkedSubject ? focalNode.linkedProblemId : undefined);
          stage.enterClosedBook(inheritedSubject, inheritedProblemId, focalNode.id);
          const loadOpts = capturedText
            ? { capturedText, syncFocal: true, preservePracticeCap: Boolean(customImageUrl) }
            : {
                subject: inheritedSubject,
                problemId: inheritedProblemId,
                syncFocal: true,
                preservePracticeCap: Boolean(customImageUrl),
              };
          blindPhotoReqIdRef.current += 1;
          setPhotoBlindBusy(false);
          setPhotoBlindError(null);
          setPhotoBlindUncertainties([]);
          const paper = current?.mathPrompt ? current : null;
          void (paper ? Promise.resolve(paper) : attempt.loadProblem(loadOpts)).then(async loaded => {
            if (customImageUrl && loaded) {
              activeProblemIdRef.current = loaded.problemId;
              const photoHash = photoSha256 ?? `photo_${Date.now()}`;
              const subjectHint: "math" | "cs408" = loaded.subject.startsWith("cs408") ? "cs408" : "math";
              const target = { url: customImageUrl, sha256: photoHash, subjectHint, problemId: loaded.problemId,
                sessionToken: paper && attempt.canEarnSolid ? paper.sessionToken : undefined };
              pendingPhotoRef.current = target;
              draft.setCustomPhoto({
                url: customImageUrl,
                width: customImageWidth ?? 1000,
                height: customImageHeight ?? 700,
                sha256: photoHash,
              });
              draft.setDraftMode("paper");
              draft.setTypedSteps([""]);
              draft.setLimitValue("");
              setPhotoBlindError(null);
              setPhotoBlindUncertainties([]);
              attempt.setFinding(null);

              await runBlindPhotoTranscription(target);
            }
          });
        }}
      />

      <SprintPassClimaxModal
        gate={climaxGate}
        shareText={buildContrastShareCopy({ estimatedScore, finding: attempt.finding })}
        onClose={() => setClimaxGate(null)}
        onUnlocked={notice => {
          setClimaxGate(null);
          showToast(notice);
          const pending = pendingPhotoRef.current;
          if (pending && pending.problemId === activeProblemIdRef.current) {
            void runBlindPhotoTranscription(pending);
          }
        }}
      />
    </>
  );

  // The dispatched request can still settle normally. A late response must not
  // change the manual draft, its verdict, or reopen a modal over the next step.
  function finishPhotoByHand() {
    if (!photoBlindBusy) return;
    blindPhotoReqIdRef.current += 1;
    setPhotoBlindBusy(false);
    setPhotoBlindUncertainties([]);
  }

  async function runBlindPhotoTranscription(target: {
    sessionToken?: string;
    url: string;
    sha256: string;
    subjectHint: "math" | "cs408";
    problemId: string;
  }) {
    const reqId = ++blindPhotoReqIdRef.current;
    const isCurrent = () => reqId === blindPhotoReqIdRef.current && target.problemId === activeProblemIdRef.current;
    setPhotoBlindBusy(true);
    setPhotoBlindError(null);
    try {
      const res = await fetch("/api/opening/practice/workbench/blind-photo", {
        method: "POST",
        headers: workbenchHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          photoHash: target.sha256,
          sessionToken: target.sessionToken,
          imageDataUrl: target.url,
          subjectHint: target.subjectHint,
        }),
      });
      if (!isCurrent()) return;
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        source?: "manual_confirm_fallback" | "vision_gateway";
        firstRead?: { image: string; token: string };
        stepBoxes?: import("./v19/use-workbench-draft").CustomPhotoDraft["stepBoxes"];
        code?: "AUTH_REQUIRED" | "CLIMAX_PAYWALL" | "FIREWALL_CAP" | "INVALID_IMAGE" | "FORBIDDEN";
        message?: string;
        steps?: string[];
        finalAnswer?: string;
        uncertainties?: string[];
        checkoutUrl?: string | null;
        contactWechat?: string | null;
        passStatus?: {
          handwrittenTrialUsed?: number;
          handwrittenTrialLimit?: number;
          shareBonusClaimed?: boolean;
          checkoutUrl?: string | null;
          contactWechat?: string | null;
        };
      } | null;
      if (!isCurrent()) return;
      if (!res.ok || !data?.ok) {
        if (data?.code === "AUTH_REQUIRED" || data?.code === "CLIMAX_PAYWALL" || data?.code === "FIREWALL_CAP") {
          const gateMsg = data.message ?? "当前手写草稿盲认额度已满，激活冲刺卡密即可继续。";
          setPhotoBlindError(gateMsg);
          setClimaxGate({
            open: true,
            reason: data.code,
            message: gateMsg,
            trialUsed: data.passStatus?.handwrittenTrialUsed,
            trialLimit: data.passStatus?.handwrittenTrialLimit,
            shareBonusClaimed: data.passStatus?.shareBonusClaimed,
            checkoutUrl: data.checkoutUrl ?? data.passStatus?.checkoutUrl,
            contactWechat: data.contactWechat ?? data.passStatus?.contactWechat,
          });
          return;
        }
        setPhotoBlindError(
          data?.message ?? "自动盲认暂时失败，可点击重试盲认，或直接在下方填写关键步骤后提交核对。",
        );
        return;
      }
      if (data.source === "manual_confirm_fallback") {
        setPhotoBlindError("没能读出这张草稿。可以重试，也可以照着照片填写步骤和结果。");
        return;
      }
      // The learner can already be editing a transcription when a retry resolves.
      const steps = data.steps;
      const finalAnswer = data.finalAnswer;
      const firstRead = data.firstRead;
      const originalToken = target.sessionToken;
      draft.draftDirtyRef.current = true;
      draft.setCustomPhoto(prev => prev?.sha256 === target.sha256
        ? { ...prev, stepBoxes: data.stepBoxes, firstRead: firstRead && originalToken && steps && finalAnswer
          ? { ...firstRead, originalToken, steps, finalAnswer } : undefined } : prev);
      if (steps?.length) draft.setTypedSteps(prev => prev.some(value => value.trim()) ? prev : steps);
      if (finalAnswer) draft.setLimitValue(prev => prev.trim() ? prev : finalAnswer);
      setPhotoBlindUncertainties(data.uncertainties ?? []);
    } catch {
      if (isCurrent()) {
        setPhotoBlindError("网络暂时波动，未完成自动盲认。可点击重试盲认，或直接对照照片填写下方关键化简步后提交判分。");
      }
    } finally {
      if (isCurrent()) {
        setPhotoBlindBusy(false);
      }
    }
  }
}
