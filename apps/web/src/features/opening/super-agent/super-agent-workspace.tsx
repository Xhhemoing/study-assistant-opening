"use client";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Plus,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import type {
  AgentRunSnapshot,
  AssistantProposalRecord,
  SourceRecord,
} from "@aistudy/contracts";
import type { StartNewGuard } from "../assistant/assistant-view";
import { AgentGreeting } from "../assistant/exploration-empty-state";
import { OpeningApiError } from "../client/api";
import { useOpeningLocale } from "../opening-copy";
import { useLayoutPref } from "../v3/shell/use-layout-pref";
import { StartComposer, type ContextChip } from "../v3/start/start-composer";
import { SplitView, type SplitPanes } from "../v3/workspace/split-view";
import { userFacingMessage } from "../../../lib/user-facing-error";
import {
  createSuperAgentApi,
  isAgentRunActive,
  type CoursePickItem,
  type SuperAgentApi,
} from "./api";
import { IntentChipsBar } from "./intent-chips-bar";
import { SuperAgentRunStream } from "./run-stream";
import {
  reconcileWorkshopArtifact,
  WorkshopPane,
  workshopTabTitle,
  type BlindQuizDraftEntry,
  type WorkshopArtifact,
} from "./workshop-pane";

const POLL_INTERVAL_MS = 1500;
const ATTACHMENT_ONLY_GOAL = "请结合上传的题目或材料进行解析与讲解";
const AUTO_ANALYZE_KEY_PREFIX = "opening:auto-analyze-key:";
const AUTO_ANALYZE_CLIENT_KEY_RE = /^agent-run-[0-9a-f-]{36}$/i;

function readOrCreateAutoAnalyzeClientKey(autoAnalyzeKey: string): string {
  const storageKey = `${AUTO_ANALYZE_KEY_PREFIX}${autoAnalyzeKey}`;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing && AUTO_ANALYZE_CLIENT_KEY_RE.test(existing)) return existing;
    const next = `agent-run-${safeRandomUUID()}`;
    window.sessionStorage.setItem(storageKey, next);
    return next;
  } catch {
    return `agent-run-${safeRandomUUID()}`;
  }
}

function clearAutoAnalyzeClientKey(autoAnalyzeKey: string): void {
  try {
    window.sessionStorage.removeItem(`${AUTO_ANALYZE_KEY_PREFIX}${autoAnalyzeKey}`);
  } catch {
    // Ignore storage access errors in private browsing or restricted contexts.
  }
}

function syncTaskUrl(runId: string | null, consumedAnalysis = false) {
  if (window.location.pathname !== "/opening/agent") return;
  const url = new URL(window.location.href);
  url.searchParams.set("mode", "super");
  if (runId) url.searchParams.set("run", runId);
  else url.searchParams.delete("run");
  if (consumedAnalysis) {
    url.searchParams.delete("analyze");
    url.searchParams.delete("sourceId");
  }
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

type RunStreamState = {
  run: AgentRunSnapshot | null;
  proposals: AssistantProposalRecord[];
};

type RunGuard = {
  session: number;
  runId: string | null;
  minRevision: number;
};

function mergeMonotonicProposals(
  previous: readonly AssistantProposalRecord[],
  incoming: readonly AssistantProposalRecord[],
): AssistantProposalRecord[] {
  if (previous.length === 0) return [...incoming];
  const previousById = new Map(previous.map(item => [item.id, item]));
  return incoming.map(next => {
    const existing = previousById.get(next.id);
    if (!existing) return next;
    if (existing.version > next.version) return existing;
    if (existing.version === next.version && existing.status !== "draft" && next.status === "draft") {
      return existing;
    }
    return next;
  });
}

export type AutoAnalyzeRequest = {
  sourceIds: string[];
  courseId?: string;
  prompt?: string;
};

export type SuperAgentWorkspaceProps = {
  api?: SuperAgentApi;
  initialRunId?: string | null;
  taskDraft?: string;
  initialCourseId?: string | null;
  initialSourceId?: string;
  initialAutoAnalyze?: AutoAnalyzeRequest | null;
  onAutoAnalyzeConsumed?: (runId: string) => void;
  onStartNewGuardChange?: (guard: StartNewGuard | null) => void;
};

/** Multi-step tasks share the Agent page's navigation, history and draft guard. */
export function SuperAgentWorkspace({
  api: apiProp,
  initialRunId = null,
  taskDraft,
  initialCourseId = null,
  initialSourceId,
  initialAutoAnalyze = null,
  onAutoAnalyzeConsumed,
  onStartNewGuardChange,
}: SuperAgentWorkspaceProps) {
  const api = useMemo(() => apiProp ?? createSuperAgentApi(), [apiProp]);
  const { locale } = useOpeningLocale();
  const composerInputRef = useRef<HTMLTextAreaElement>(null);

  const [pref, setPref] = useLayoutPref();
  const [draft, setDraft] = useState(taskDraft ?? "");
  const [composerResetKey, setComposerResetKey] = useState(0);
  const [selectedContext, setSelectedContext] = useState<ContextChip[]>(() =>
    initialCourseId
      ? [{ id: `course:${initialCourseId}`, label: "当前课程", kind: "course" }]
      : [],
  );
  const [allUploadedSources, setAllUploadedSources] = useState<ContextChip[]>([]);
  const [fetchedCourses, setFetchedCourses] = useState<CoursePickItem[]>([]);
  const appliedInitialCourseRef = useRef<string | undefined>(initialCourseId ?? undefined);
  const appliedInitialSourceRef = useRef<string | undefined>(undefined);
  const prevInitialCourseRef = useRef<string | null | undefined>(initialCourseId);
  const prevInitialSourceRef = useRef<string | undefined>(initialSourceId);

  const [runState, setRunState] = useState<RunStreamState>({ run: null, proposals: [] });
  const runGuardRef = useRef<RunGuard>({ session: 0, runId: null, minRevision: 0 });
  const restoreCancelledRef = useRef(false);
  const prevInitialRunIdRef = useRef<string | null>(initialRunId);
  const autoAnalyzeDispatchedKeyRef = useRef<string | null>(null);
  const autoAnalyzeMountedRef = useRef(true);
  const onAutoAnalyzeConsumedRef = useRef(onAutoAnalyzeConsumed);
  onAutoAnalyzeConsumedRef.current = onAutoAnalyzeConsumed;
  const [unavailableRunId, setUnavailableRunId] = useState<string | null>(null);
  const [initialRunUnavailable, setInitialRunUnavailable] = useState(false);
  const uploadedFileCache = useMemo(() => new WeakMap<File, SourceRecord>(), [api]);
  const pendingDispatchKeysRef = useRef<Map<string, string>>(new Map());

  const [dispatching, setDispatching] = useState(false);
  const [steering, setSteering] = useState(false);
  const [composerBusy, setComposerBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [dispatchError, setDispatchError] = useState("");
  const [runActionError, setRunActionError] = useState("");

  const [pendingProposalIds, setPendingProposalIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const pendingProposalRef = useRef<Set<string>>(new Set());

  const [activeWorkshop, setActiveWorkshop] = useState<WorkshopArtifact | null>(null);
  const workshopOpenedRef = useRef(false);
  const [blindQuizDrafts, setBlindQuizDrafts] = useState<Record<string, BlindQuizDraftEntry>>({});

  const hasUnsavedWorkshopState = Boolean(draft.trim() || selectedContext.length > 0 || composerBusy);
  const isStartNewBlocked = useCallback(() => dispatching || steering, [dispatching, steering]);
  const confirmStartNew = useCallback(() => {
    if (isStartNewBlocked()) return false;
    if (!hasUnsavedWorkshopState) return true;
    if (!window.confirm("放弃当前还没发送的任务草稿？")) return false;
    setDraft("");
    setSelectedContext([]);
    setComposerResetKey(value => value + 1);
    return true;
  }, [hasUnsavedWorkshopState, isStartNewBlocked]);
  const blocked = dispatching || steering;
  const isStartNewBlockedRef = useRef(isStartNewBlocked);
  isStartNewBlockedRef.current = isStartNewBlocked;
  const confirmStartNewRef = useRef(confirmStartNew);
  confirmStartNewRef.current = confirmStartNew;
  useEffect(() => {
    if (!onStartNewGuardChange) return;
    onStartNewGuardChange({ blocked, isBlocked: () => isStartNewBlockedRef.current(), confirm: () => confirmStartNewRef.current() });
    return () => onStartNewGuardChange(null);
  }, [blocked, onStartNewGuardChange]);

  const activeRun = runState.run;
  const proposals = runState.proposals;
  const runUnavailable = Boolean(activeRun && unavailableRunId === activeRun.id);
  const resolvedWorkshop = useMemo(
    () => reconcileWorkshopArtifact(activeWorkshop, activeRun, proposals),
    [activeWorkshop, activeRun, proposals],
  );

  const availableSources = useMemo<ContextChip[]>(() => {
    const pinnedIds = new Set<string>(
      selectedContext.filter(chip => chip.id.startsWith("source:")).map(chip => chip.id),
    );
    if (initialSourceId) pinnedIds.add(`source:${initialSourceId}`);
    const top = allUploadedSources.slice(0, 12);
    const topIds = new Set(top.map(chip => chip.id));
    const pinned = allUploadedSources.filter(chip => pinnedIds.has(chip.id) && !topIds.has(chip.id));
    return [...top, ...pinned];
  }, [allUploadedSources, initialSourceId, selectedContext]);

  const availableContext = useMemo<ContextChip[]>(() => {
    const courses = fetchedCourses;
    const courseChips: ContextChip[] = courses.map(course => ({
      id: `course:${course.id}`,
      label: course.title,
      kind: "course",
    }));
    return [...courseChips, ...availableSources];
  }, [fetchedCourses, availableSources]);

  // Remove auto-attached chips if the parent explicitly unlinks initialCourseId / initialSourceId.
  useEffect(() => {
    const prevCourse = prevInitialCourseRef.current;
    const prevSource = prevInitialSourceRef.current;
    prevInitialCourseRef.current = initialCourseId;
    prevInitialSourceRef.current = initialSourceId;
    const removeIds = new Set<string>();
    if (prevCourse && !initialCourseId && appliedInitialCourseRef.current === prevCourse) {
      removeIds.add(`course:${prevCourse}`);
      appliedInitialCourseRef.current = undefined;
    }
    if (prevSource && !initialSourceId && appliedInitialSourceRef.current === prevSource) {
      removeIds.add(`source:${prevSource}`);
      appliedInitialSourceRef.current = undefined;
    }
    if (removeIds.size > 0) {
      setSelectedContext(current => {
        const next = current.filter(item => !removeIds.has(item.id));
        return next.length === current.length ? current : next;
      });
    }
  }, [initialCourseId, initialSourceId]);

  // Pre-select linked course/source ContextChips once per provided ID (resolves against full uploaded list).
  useEffect(() => {
    if (!initialCourseId && !initialSourceId) return;
    const toAdd: ContextChip[] = [];
    if (initialCourseId && appliedInitialCourseRef.current !== initialCourseId) {
      const courseChip = availableContext.find(chip => chip.id === `course:${initialCourseId}`);
      if (courseChip) {
        appliedInitialCourseRef.current = initialCourseId;
        toAdd.push(courseChip);
      }
    }
    if (initialSourceId && appliedInitialSourceRef.current !== initialSourceId) {
      const sourceChip = allUploadedSources.find(chip => chip.id === `source:${initialSourceId}`);
      if (sourceChip) {
        appliedInitialSourceRef.current = initialSourceId;
        toAdd.push(sourceChip);
      }
    }
    if (toAdd.length === 0) return;
    setSelectedContext(current => {
      let next = current;
      for (const chip of toAdd) {
        if (next.some(item => item.id === chip.id)) continue;
        if (chip.kind === "course") {
          next = next.filter(item => item.kind !== "course" && !item.id.startsWith("course:"));
        }
        next = [...next, chip];
      }
      return next;
    });
  }, [availableContext, allUploadedSources, initialCourseId, initialSourceId]);

  useEffect(() => {
    const courses = fetchedCourses;
    if (courses.length === 0) return;
    const titleById = new Map(courses.map(course => [`course:${course.id}`, course.title]));
    setSelectedContext(current => {
      let changed = false;
      const next = current.map(chip => {
        const resolved = titleById.get(chip.id);
        if (resolved && chip.label !== resolved) {
          changed = true;
          return { ...chip, label: resolved };
        }
        return chip;
      });
      return changed ? next : current;
    });
  }, [fetchedCourses]);

  const autoAnalyzeKey =
    !initialRunId && initialAutoAnalyze && initialAutoAnalyze.sourceIds.length > 0
      ? JSON.stringify([
          initialAutoAnalyze.sourceIds,
          initialAutoAnalyze.courseId ?? null,
          initialAutoAnalyze.prompt ?? null,
        ])
      : null;

  const applyGuardedDetail = useCallback(
    (
      session: number,
      detail: { run: AgentRunSnapshot; proposals: AssistantProposalRecord[] },
    ) => {
      const guard = runGuardRef.current;
      if (guard.session !== session) return;
      if (guard.runId !== null && guard.runId !== detail.run.id) return;
      if (guard.runId === detail.run.id && detail.run.revision < guard.minRevision) return;

      runGuardRef.current = {
        session,
        runId: detail.run.id,
        minRevision: Math.max(guard.minRevision, detail.run.revision),
      };
      setRunState(previous => {
        if (previous.run && previous.run.id !== detail.run.id) return previous;
        if (
          previous.run &&
          previous.run.id === detail.run.id &&
          detail.run.revision < previous.run.revision
        ) {
          return previous;
        }
        const mergedProposals =
          previous.run && previous.run.id === detail.run.id
            ? mergeMonotonicProposals(previous.proposals, detail.proposals)
            : detail.proposals;
        return { run: detail.run, proposals: mergedProposals };
      });
    },
    [],
  );

  const closeWorkshop = useCallback(() => {
    workshopOpenedRef.current = false;
    setActiveWorkshop(null);
    setPref({ split: [] });
  }, [setPref]);
  const closeWorkshopRef = useRef(closeWorkshop);
  closeWorkshopRef.current = closeWorkshop;

  // Restore explicitly linked run (or latest active/recent run) after hydration or when initialRunId changes.
  useEffect(() => {
    const controller = new AbortController();
    const initialRunChanged = prevInitialRunIdRef.current !== initialRunId;
    prevInitialRunIdRef.current = initialRunId;
    // Our own dispatch/reset just updated the URL. Keep its state and in-flight read.
    if (initialRunChanged && restoreCancelledRef.current && runGuardRef.current.runId === initialRunId) return;

    if (initialRunChanged) {
      restoreCancelledRef.current = false;
      runGuardRef.current = {
        session: runGuardRef.current.session + 1,
        runId: null,
        minRevision: 0,
      };
      setUnavailableRunId(null);
      setInitialRunUnavailable(false);
      setRunActionError("");
      setRunState({ run: null, proposals: [] });
      setBlindQuizDrafts({});
      closeWorkshopRef.current();
    }

    const restoreSession = runGuardRef.current.session;

    if (initialRunId) {
      setInitialRunUnavailable(false);
      void api
        .getRun(initialRunId, controller.signal)
        .then(detail => {
          if (controller.signal.aborted || restoreCancelledRef.current) return;
          setInitialRunUnavailable(false);
          applyGuardedDetail(restoreSession, detail);
        })
        .catch(cause => {
          if (controller.signal.aborted || restoreCancelledRef.current) return;
          if (runGuardRef.current.session !== restoreSession) return;
          if (cause instanceof OpeningApiError && (cause.status === 404 || cause.status === 403)) {
            setRunState({ run: null, proposals: [] });
            setInitialRunUnavailable(true);
          }
        });
    } else if (!autoAnalyzeKey && taskDraft === undefined) {
      void api.listRuns(5, controller.signal).then(runs => {
        if (controller.signal.aborted || restoreCancelledRef.current || runs.length === 0) return;
        if (runGuardRef.current.session !== restoreSession) return;
        const resumable = runs.find(run => isAgentRunActive(run.status)) ?? runs[0];
        if (!resumable) return;
        applyGuardedDetail(restoreSession, { run: resumable, proposals: [] });
        void api
          .getRun(resumable.id, controller.signal)
          .then(detail => {
            if (controller.signal.aborted || restoreCancelledRef.current) return;
            applyGuardedDetail(restoreSession, detail);
          })
          .catch(() => undefined);
      });
    }

    return () => controller.abort();
  }, [api, applyGuardedDetail, autoAnalyzeKey, initialRunId, taskDraft]);

  useEffect(() => {
    autoAnalyzeMountedRef.current = true;
    return () => {
      autoAnalyzeMountedRef.current = false;
    };
  }, []);

  // Auto-dispatch deep-linked or 1-click material analysis exactly once (StrictMode-safe).
  useEffect(() => {
    if (!autoAnalyzeKey || !initialAutoAnalyze) return;
    if (autoAnalyzeDispatchedKeyRef.current === autoAnalyzeKey) return;
    autoAnalyzeDispatchedKeyRef.current = autoAnalyzeKey;
    restoreCancelledRef.current = true;
    const nextSession = runGuardRef.current.session + 1;
    runGuardRef.current = { session: nextSession, runId: null, minRevision: 0 };
    setDispatching(true);
    setDispatchError("");
    setRunActionError("");
    setUnavailableRunId(null);
    setInitialRunUnavailable(false);
    const clientKey = readOrCreateAutoAnalyzeClientKey(autoAnalyzeKey);
    void (async () => {
      if (initialAutoAnalyze.courseId && initialAutoAnalyze.sourceIds.length > 0 && api.ensureCourseMaterials) {
        await api.ensureCourseMaterials(initialAutoAnalyze.courseId, initialAutoAnalyze.sourceIds);
      }
      return api.dispatchRun({
        text: initialAutoAnalyze.prompt?.trim() || ATTACHMENT_ONLY_GOAL,
        sourceIds: initialAutoAnalyze.sourceIds,
        courseId: initialAutoAnalyze.courseId,
        clientKey,
      });
    })()
      .then(async created => {
        if (!autoAnalyzeMountedRef.current) return;
        applyGuardedDetail(nextSession, { run: created.run, proposals: [] });
        syncTaskUrl(created.run.id, true);
        clearAutoAnalyzeClientKey(autoAnalyzeKey);
        onAutoAnalyzeConsumedRef.current?.(created.run.id);
        try {
          const detail = await api.getRun(created.run.id);
          if (autoAnalyzeMountedRef.current) {
            applyGuardedDetail(nextSession, detail);
          }
        } catch {
          // Keep the created run; active polling will reconcile proposals once ready.
        }
      })
      .catch(cause => {
        if (cause instanceof OpeningApiError && cause.status >= 400 && cause.status < 500) {
          clearAutoAnalyzeClientKey(autoAnalyzeKey);
        }
        if (!autoAnalyzeMountedRef.current) return;
        setDispatchError(userFacingMessage(cause, "暂时无法启动材料分析，请稍后重试。"));
      })
      .finally(() => {
        if (autoAnalyzeMountedRef.current) setDispatching(false);
      });
  }, [api, applyGuardedDetail, autoAnalyzeKey, initialAutoAnalyze]);

  // Load context picker options in the background without blocking input or run restoration.
  useEffect(() => {
    const controller = new AbortController();

    void api.listSources(controller.signal).then(sources => {
      if (controller.signal.aborted) return;
      setAllUploadedSources(
        sources
          .filter(source => source.uploadState === "uploaded")
          .map(source => ({ id: `source:${source.id}`, label: source.name, kind: "source" })),
      );
    });

    void api.listCourses(controller.signal).then(courses => {
      if (controller.signal.aborted) return;
      setFetchedCourses(courses);
    });

    return () => controller.abort();
  }, [api]);

  // Poll active run every ~1.5s ONLY while queued or running; stop immediately on terminal status or 404.
  const activeRunId = activeRun?.id ?? null;
  const activeRunStatus = activeRun?.status ?? null;
  useEffect(() => {
    if (activeRunId) window.dispatchEvent(new Event("opening:conversations-changed"));
  }, [activeRunId, activeRunStatus]);
  useEffect(() => {
    if (
      !activeRunId ||
      !activeRunStatus ||
      !isAgentRunActive(activeRunStatus) ||
      unavailableRunId === activeRunId
    ) {
      return;
    }
    let disposed = false;
    let inFlight = false;
    const controller = new AbortController();
    const pollSession = runGuardRef.current.session;

    const timer = window.setInterval(() => {
      if (disposed || inFlight) return;
      inFlight = true;
      void api
        .getRun(activeRunId, controller.signal)
        .then(detail => {
          if (disposed) return;
          applyGuardedDetail(pollSession, detail);
        })
        .catch(cause => {
          if (disposed) return;
          if (cause instanceof OpeningApiError && cause.status === 404) {
            disposed = true;
            window.clearInterval(timer);
            if (
              runGuardRef.current.session === pollSession &&
              runGuardRef.current.runId === activeRunId
            ) {
              setUnavailableRunId(activeRunId);
            }
          }
        })
        .finally(() => {
          inFlight = false;
        });
    }, POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [api, activeRunId, activeRunStatus, applyGuardedDetail, unavailableRunId]);

  // When SplitView closes via its X button or Escape, clear activeWorkshop cleanly.
  useEffect(() => {
    if (activeWorkshop && workshopOpenedRef.current && !pref.split.includes("sources")) {
      workshopOpenedRef.current = false;
      setActiveWorkshop(null);
    }
  }, [activeWorkshop, pref.split]);

  // When a steered revision drops the open step/proposal, close the stale workshop pane cleanly.
  useEffect(() => {
    if (activeWorkshop && !resolvedWorkshop) {
      workshopOpenedRef.current = false;
      setActiveWorkshop(null);
      setPref({ split: [] });
    }
  }, [activeWorkshop, resolvedWorkshop, setPref]);

  const openWorkshop = useCallback(
    (artifact: WorkshopArtifact) => {
      workshopOpenedRef.current = true;
      setActiveWorkshop(artifact);
      setPref({ split: ["sources"] });
    },
    [setPref],
  );

  const handleUpdateBlindQuizDraft = useCallback(
    (draftKey: string, patch: Partial<BlindQuizDraftEntry>) => {
      setBlindQuizDrafts(current => {
        const previous = current[draftKey] ?? { answer: "", saved: false };
        return {
          ...current,
          [draftKey]: { ...previous, ...patch },
        };
      });
    },
    [],
  );

  const handleSelectPrefillChip = useCallback(
    (prompt: string) => {
      if (dispatching) return;
      setDraft(prompt);
      composerInputRef.current?.focus();
    },
    [dispatching],
  );

  const handleDispatch = useCallback(
    async (text: string, files: File[]) => {
      const trimmed = text.trim();
      const goal = trimmed || (files.length > 0 ? ATTACHMENT_ONLY_GOAL : "");
      if (!goal || dispatching) return;

      const courseChip = selectedContext.find(chip => chip.id.startsWith("course:"));
      const pickedSourceIds = selectedContext
        .filter(chip => chip.id.startsWith("source:"))
        .map(chip => chip.id.slice("source:".length));

      const baseSession = runGuardRef.current.session;
      restoreCancelledRef.current = true;
      setDispatching(true);
      setDispatchError("");
      setRunActionError("");
      try {
        const uploadedSources: SourceRecord[] = [];
        for (const file of files) {
          const cached = uploadedFileCache.get(file);
          if (cached) {
            uploadedSources.push(cached);
            continue;
          }
          const uploaded = await api.uploadAttachment(file);
          uploadedFileCache.set(file, uploaded);
          uploadedSources.push(uploaded);
        }
        if (runGuardRef.current.session !== baseSession) return;
        if (uploadedSources.length > 0) {
          setAllUploadedSources(current => {
            const existing = new Set(current.map(chip => chip.id));
            const additions: ContextChip[] = uploadedSources
              .filter(source => !existing.has(`source:${source.id}`))
              .map(source => ({
                id: `source:${source.id}`,
                label: source.name,
                kind: "source",
              }));
            return additions.length > 0 ? [...additions, ...current] : current;
          });
        }

        const mergedSourceIds = [
          ...new Set([...pickedSourceIds, ...uploadedSources.map(source => source.id)]),
        ];
        const courseId = courseChip ? courseChip.id.slice("course:".length) : undefined;
        if (courseId && mergedSourceIds.length > 0 && api.ensureCourseMaterials) {
          await api.ensureCourseMaterials(courseId, mergedSourceIds);
          if (runGuardRef.current.session !== baseSession) return;
        }
        const dispatchSignature = JSON.stringify({
          text: goal,
          sourceIds: [...mergedSourceIds].sort(),
          courseId: courseId ?? null,
          mode: null,
          purpose: null,
          contextAnchor: null,
        });
        let clientKey = pendingDispatchKeysRef.current.get(dispatchSignature);
        if (!clientKey) {
          clientKey = `agent-run-${safeRandomUUID()}`;
          if (pendingDispatchKeysRef.current.size >= 20) {
            const oldestKey = pendingDispatchKeysRef.current.keys().next().value;
            if (oldestKey !== undefined) {
              pendingDispatchKeysRef.current.delete(oldestKey);
            }
          }
          pendingDispatchKeysRef.current.set(dispatchSignature, clientKey);
        }

        let created: Awaited<ReturnType<SuperAgentApi["dispatchRun"]>>;
        try {
          created = await api.dispatchRun({
            text: goal,
            courseId,
            sourceIds: mergedSourceIds.length > 0 ? mergedSourceIds : undefined,
            clientKey,
          });
          pendingDispatchKeysRef.current.delete(dispatchSignature);
        } catch (dispatchCause) {
          if (dispatchCause instanceof OpeningApiError && dispatchCause.status === 409) {
            pendingDispatchKeysRef.current.delete(dispatchSignature);
          }
          throw dispatchCause;
        }

        if (runGuardRef.current.session !== baseSession) return;

        const nextSession = runGuardRef.current.session + 1;
        runGuardRef.current = {
          session: nextSession,
          runId: created.run.id,
          minRevision: created.run.revision,
        };
        setUnavailableRunId(null);
        setInitialRunUnavailable(false);
        setBlindQuizDrafts({});
        closeWorkshop();
        setRunState({ run: created.run, proposals: [] });
        setDraft("");
        syncTaskUrl(created.run.id);

        try {
          const detail = await api.getRun(created.run.id);
          applyGuardedDetail(nextSession, detail);
        } catch {
          // Keep the created run; active polling will reconcile proposals once ready.
        }
      } catch (cause) {
        if (runGuardRef.current.session !== baseSession) return;
        setDispatchError(userFacingMessage(cause, "任务暂时无法派发，请稍后重试。"));
        throw cause;
      } finally {
        setDispatching(false);
      }
    },
    [api, applyGuardedDetail, closeWorkshop, dispatching, selectedContext, uploadedFileCache],
  );

  const handleSteer = useCallback(
    async (instruction: string) => {
      if (!activeRun || steering || runUnavailable) return;
      const targetRunId = activeRun.id;
      const targetSession = runGuardRef.current.session;
      setSteering(true);
      setRunActionError("");
      try {
        const steered = await api.steerRun(targetRunId, {
          instruction,
          expectedRevision: activeRun.revision,
        });
        if (
          runGuardRef.current.session === targetSession &&
          runGuardRef.current.runId === steered.run.id
        ) {
          runGuardRef.current.minRevision = Math.max(
            runGuardRef.current.minRevision,
            steered.run.revision,
          );
          setUnavailableRunId(null);
          setRunState(previous => {
            if (!previous.run || previous.run.id !== steered.run.id) return previous;
            if (steered.run.revision < previous.run.revision) return previous;
            return { ...previous, run: steered.run };
          });
        }
      } catch (cause) {
        setRunActionError(userFacingMessage(cause, "方向调整未能生效，请重新读取后重试。"));
        throw cause;
      } finally {
        setSteering(false);
      }
    },
    [activeRun, api, runUnavailable, steering],
  );

  const handleCancel = useCallback(async () => {
    if (!activeRun || cancelling || runUnavailable) return;
    const targetRunId = activeRun.id;
    const targetSession = runGuardRef.current.session;
    setCancelling(true);
    setRunActionError("");
    try {
      const cancelled = await api.cancelRun(targetRunId, {
        expectedRevision: activeRun.revision,
      });
      if (
        runGuardRef.current.session === targetSession &&
        runGuardRef.current.runId === cancelled.run.id
      ) {
        runGuardRef.current.minRevision = Math.max(
          runGuardRef.current.minRevision,
          cancelled.run.revision,
        );
        setRunState(previous => {
          if (!previous.run || previous.run.id !== cancelled.run.id) return previous;
          if (cancelled.run.revision < previous.run.revision) return previous;
          return { run: cancelled.run, proposals: [] };
        });
        if (activeWorkshop?.kind === "proposal") {
          closeWorkshop();
        }
      }
    } catch (cause) {
      setRunActionError(userFacingMessage(cause, "暂时无法取消任务，请稍后重试。"));
    } finally {
      setCancelling(false);
    }
  }, [activeRun, activeWorkshop?.kind, api, cancelling, closeWorkshop, runUnavailable]);

  const handleResetRun = useCallback(() => {
    if (dispatching || steering) return;
    restoreCancelledRef.current = true;
    runGuardRef.current = {
      session: runGuardRef.current.session + 1,
      runId: null,
      minRevision: 0,
    };
    setUnavailableRunId(null);
    setRunState({ run: null, proposals: [] });
    setBlindQuizDrafts({});
    setRunActionError("");
    closeWorkshop();
    syncTaskUrl(null);
  }, [closeWorkshop, dispatching, steering]);

  const handleRestoreQuestion = useCallback(() => {
    if (!activeRun || runUnavailable || dispatching || steering || cancelling || hasUnsavedWorkshopState ||
      (activeRun.status !== "failed" && activeRun.status !== "partial_failed") ||
      activeRun.steps.some(step => step.state === "outcome_unknown" || step.result?.outcomeUnknownNotice)) return;
    const question = activeRun.goalSummary;
    handleResetRun();
    setDraft(question);
    composerInputRef.current?.focus();
  }, [activeRun, cancelling, dispatching, handleResetRun, hasUnsavedWorkshopState, runUnavailable, steering]);

  const handleDecideProposal = useCallback(
    async (proposal: AssistantProposalRecord, action: "accept" | "reject") => {
      if (pendingProposalRef.current.has(proposal.id)) return proposal;
      pendingProposalRef.current.add(proposal.id);
      setPendingProposalIds(new Set(pendingProposalRef.current));
      try {
        const updated = await api.decideProposal(proposal.id, {
          expectedVersion: proposal.version,
          action,
          clientKey: `super-agent-proposal:${proposal.id}:${proposal.version}:${action}`,
        });
        setRunState(previous => ({
          ...previous,
          proposals: previous.proposals.map(item => {
            if (item.id !== updated.id) return item;
            if (item.version > updated.version) return item;
            return updated;
          }),
        }));
        return updated;
      } finally {
        pendingProposalRef.current.delete(proposal.id);
        setPendingProposalIds(new Set(pendingProposalRef.current));
      }
    },
    [api],
  );

  const workshopPanes = useMemo<SplitPanes>(() => {
    if (!resolvedWorkshop) return {};
    const blindQuizScopeKey =
      activeRun && resolvedWorkshop.kind === "blind_quiz"
        ? `${activeRun.id}:${activeRun.revision}:${resolvedWorkshop.stepJobId ?? "quiz"}`
        : undefined;
    return {
      sources: {
        label: workshopTabTitle(resolvedWorkshop),
        icon: <Sparkles size={14} aria-hidden="true" />,
        render: () => (
          <WorkshopPane
            artifact={resolvedWorkshop}
            onClose={closeWorkshop}
            pendingProposalIds={pendingProposalIds}
            blindQuizScopeKey={blindQuizScopeKey}
            blindQuizDrafts={blindQuizDrafts}
            onUpdateBlindQuizDraft={handleUpdateBlindQuizDraft}
            onSelectCitation={citation =>
              openWorkshop({
                kind: "citation",
                stepJobId: resolvedWorkshop.kind === "proposal" ? undefined : resolvedWorkshop.stepJobId,
                title: citation.label,
                citation,
                conversationId: activeRun?.conversationId,
              })
            }
            onDecideProposal={handleDecideProposal}
          />
        ),
      },
    };
  }, [
    activeRun,
    blindQuizDrafts,
    resolvedWorkshop,
    closeWorkshop,
    handleDecideProposal,
    handleUpdateBlindQuizDraft,
    openWorkshop,
    pendingProposalIds,
  ]);

  const hasActiveRun = Boolean(activeRun);
  const newTaskLabel = locale === "en" ? "New task" : "新任务";

  return (
    <div
      data-super-agent-workspace="agent"
      className="flex h-full min-h-0 w-full flex-col bg-bg text-text"
    >
      <div className="min-h-0 flex-1">
        <SplitView panes={workshopPanes}>
          <div className="h-full min-h-0 overflow-y-auto [scrollbar-gutter:stable]">
            <div
              className={`@container mx-auto flex min-h-full w-full max-w-[820px] flex-col px-4 sm:px-8 ${
                hasActiveRun ? "justify-start gap-6 py-4 sm:py-6" : "justify-center gap-5 py-6 sm:py-10"
              }`}
            >
              {/* Calm editorial greeting when no run is open; single quiet top bar when a run is active */}
              {hasActiveRun ? (
                <header className="flex items-center justify-between gap-3">
                  <p className="truncate text-xs font-medium text-text-3">{locale === "en" ? "Active task" : "当前任务"}</p>
                  <button
                    type="button"
                    disabled={dispatching || steering}
                    data-super-agent-new-task="true"
                    onClick={handleResetRun}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 text-xs font-medium text-text-2 transition-colors hover:border-studio-pine/40 hover:bg-studio-pine-soft/45 hover:text-studio-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-pine disabled:pointer-events-none disabled:opacity-45"
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>{newTaskLabel}</span>
                  </button>
                </header>
              ) : (
                <AgentGreeting
                  locale={locale}
                  subtitle={locale === "en"
                    ? "Hand off multi-step study tasks: read handouts, draft a sprint plan, generate blind quizzes, or verify concepts."
                    : "交给助手多步学习任务：拆讲义、排冲刺、出盲测题或深度梳理概念。"}
                />
              )}

              {/* Live Super-agent Task Stream (fixed slot above composer so visual and keyboard Tab order align without remounting StartComposer) */}
              {activeRun ? (
                <SuperAgentRunStream
                  run={activeRun}
                  proposals={proposals}
                  unavailable={runUnavailable}
                  steering={steering}
                  cancelling={cancelling}
                  actionError={runActionError}
                  pendingProposalIds={pendingProposalIds}
                  onSteer={handleSteer}
                  onCancel={handleCancel}
                  onReset={handleResetRun}
                  onRestoreQuestion={handleRestoreQuestion}
                  restoreQuestionDisabled={hasUnsavedWorkshopState || dispatching}
                  onOpenWorkshop={openWorkshop}
                  onDecideProposal={handleDecideProposal}
                />
              ) : null}

              {/* Unified Centered Agent-First Composer */}
              <section aria-label="任务输入台" className="space-y-2.5">
                <StartComposer
                  key={composerResetKey}
                  hideHeader
                  hideFooterNav
                  compact={hasActiveRun}
                  draft={draft}
                  onDraftChange={setDraft}
                  inputRef={composerInputRef}
                  inputAriaLabel="消息输入"
                  placeholder="输入任何学习目标、贴一道题，或用 @ 挂载课程与资料…"
                  submitLabel="派发任务"
                  busy={dispatching}
                  onBusyChange={setComposerBusy}
                  context={selectedContext}
                  availableContext={availableContext}
                  onAddContext={chip =>
                    setSelectedContext(current => {
                      if (current.some(item => item.id === chip.id)) return current;
                      const isCourse = chip.id.startsWith("course:") || chip.kind === "course";
                      const base = isCourse
                        ? current.filter(
                            item => !item.id.startsWith("course:") && item.kind !== "course",
                          )
                        : current;
                      return [...base, chip];
                    })
                  }
                  onRemoveContext={id =>
                    setSelectedContext(current => current.filter(item => item.id !== id))
                  }
                  onSubmit={handleDispatch}
                />
                {!hasActiveRun ? (
                  <IntentChipsBar
                    mode="agent"
                    disabled={dispatching}
                    onPrefill={handleSelectPrefillChip}
                  />
                ) : null}
                {dispatchError ? (
                  <p role="alert" className="rounded-ctl bg-warn-soft px-3.5 py-2 text-meta text-warn">
                    {dispatchError}
                  </p>
                ) : null}
              </section>

                {/* Initial ?run=<uuid> deep link unavailable notice */}
                {!hasActiveRun && initialRunUnavailable ? (
                  <div
                    role="alert"
                    data-super-agent-initial-run-unavailable="true"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-warn/30 bg-warn-soft px-4 py-3.5 text-meta text-warn"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                      <span>该学习任务记录已不存在或无权查看，你可以关闭提示后重新发起新任务。</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInitialRunUnavailable(false)}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-warn/40 bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>我知道了</span>
                    </button>
                  </div>
                ) : null}
              </div>
          </div>
        </SplitView>
      </div>
    </div>
  );
}
