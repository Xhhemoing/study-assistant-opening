"use client";
import { safeRandomUUID } from "../../../lib/client-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  ChevronDown,
  Clock,
  Compass,
  Cpu,
  History,
  Layers,
  Lock,
  PenLine,
  Plus,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import type {
  AgentRunSnapshot,
  AssistantProposalRecord,
  SourceRecord,
  TeachingActivity,
} from "@aistudy/contracts";
import { openAssistantDrawer } from "../assistant/assistant-entry";
import type { StartNewGuard } from "../assistant/assistant-view";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { OpeningApiError } from "../client/api";
import { CourseStudyContextTools } from "../courses/course-study-context-tools";
import { useOpeningLocale, type OpeningLocale } from "../opening-copy";
import { hasNoTodayCourses, type TodayResumeState } from "../planning/today-read";
import { TodayResumeBody } from "../planning/today-resume-view";
import { localDateKey, resolveTodayTimeZone } from "../planning/today-view";
import { useDueReviewCount } from "../shell/review-count";
import { TeachingLoopTrialEmpty } from "../teaching/teaching-loop-trial-empty";
import { TeachingContinueEntry } from "../teaching/teaching-workspace";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useLayoutPref } from "../v3/shell/use-layout-pref";
import { StartComposer, type ContextChip } from "../v3/start/start-composer";
import { SplitView, type SplitPanes } from "../v3/workspace/split-view";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { deriveTodayActionCards, type TodayActionCard } from "./action-cards";
import {
  createSuperAgentApi,
  isAgentRunActive,
  type CoursePickItem,
  type SuperAgentApi,
} from "./api";
import {
  getSuperAgentHeaderCopy,
  getSuperAgentIntentChips,
  isSafeOpeningHref,
  type IntentChipIcon,
  type SuperAgentIntentChip,
  type SuperAgentMode,
} from "./intent-chips";
import { SuperAgentRunStream } from "./run-stream";
import {
  reconcileWorkshopArtifact,
  WorkshopPane,
  workshopTabTitle,
  type BlindQuizDraftEntry,
  type WorkshopArtifact,
} from "./workshop-pane";

const POLL_INTERVAL_MS = 1500;
const PRIMARY_CHIP_LIMIT = 3;
const ATTACHMENT_ONLY_GOAL = "请结合上传的题目或材料进行解析与讲解";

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

function friendlyDateLabel(date: Date, timeZone: string, locale: OpeningLocale = "zh"): string {
  try {
    return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
      month: locale === "en" ? "short" : "long",
      day: "numeric",
      weekday: "short",
      timeZone,
    })
      .format(date)
      .replace(/\s+/g, " ");
  } catch {
    return localDateKey(date, timeZone);
  }
}

export type SuperAgentWorkspaceProps = {
  mode: "today" | "agent";
  todayState?: TodayResumeState;
  todayActivities?: readonly TeachingActivity[];
  timeZone?: string;
  teachingCompileEnabled?: boolean;
  api?: SuperAgentApi;
  initialDueCardCount?: number;
  initialRunId?: string | null;
  embedded?: boolean;
  onStartNewGuardChange?: (guard: StartNewGuard | null) => void;
};

/**
 * 极简居中 Agent-First 主画布：统一承载 /opening/today 与 /opening/agent?mode=super。
 * 冷启动保持居中零干扰；派发后在画布中实时呈现多子任务流、随时转向/取消与显式一键确认建议卡；
 * 右侧 SplitView 工作台默认完全关闭，仅在点击引文、盲测、冲刺草案或闪卡预览时按需挂载。
 */
export function SuperAgentWorkspace({
  mode,
  todayState,
  todayActivities,
  timeZone: workspaceTimeZone,
  teachingCompileEnabled = true,
  api: apiProp,
  initialDueCardCount,
  initialRunId = null,
  embedded = false,
  onStartNewGuardChange,
}: SuperAgentWorkspaceProps) {
  const api = useMemo(() => apiProp ?? createSuperAgentApi(), [apiProp]);
  const capabilities = useOpeningCapabilities();
  const { locale } = useOpeningLocale();
  const timeZone = useMemo(() => resolveTodayTimeZone(workspaceTimeZone), [workspaceTimeZone]);
  const liveDueCount = useDueReviewCount(mode === "today" ? "/opening/today" : "/opening/agent");
  const dueCardCount = initialDueCardCount ?? liveDueCount ?? 0;
  const headerCopy = useMemo(() => getSuperAgentHeaderCopy(mode, locale), [mode, locale]);
  const intentChips = useMemo(() => getSuperAgentIntentChips(mode, locale), [mode, locale]);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);

  const [localActivities, setLocalActivities] = useState<TeachingActivity[]>(() =>
    todayActivities ? [...todayActivities] : [],
  );
  useEffect(() => {
    setLocalActivities(todayActivities ? [...todayActivities] : []);
  }, [todayActivities]);
  const [activeStandaloneId, setActiveStandaloneId] = useState<string | null>(null);
  const [standaloneCtaNonce, setStandaloneCtaNonce] = useState(0);

  const [pref, setPref] = useLayoutPref();
  const [draft, setDraft] = useState("");
  const [composerResetKey, setComposerResetKey] = useState(0);
  const [selectedContext, setSelectedContext] = useState<ContextChip[]>([]);
  const [availableSources, setAvailableSources] = useState<ContextChip[]>([]);
  const [fetchedCourses, setFetchedCourses] = useState<CoursePickItem[]>([]);

  const [runState, setRunState] = useState<RunStreamState>({ run: null, proposals: [] });
  const runGuardRef = useRef<RunGuard>({ session: 0, runId: null, minRevision: 0 });
  const restoreCancelledRef = useRef(false);
  const prevInitialRunIdRef = useRef<string | null>(initialRunId);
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
    if (!window.confirm("开始新对话？当前未发送的多步任务草稿将被清空。")) return false;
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

  const serverCourses = useMemo<CoursePickItem[]>(() => {
    if (todayState?.courses?.status !== "ready") return [];
    return todayState.courses.items
      .filter(course => !course.archivedAt)
      .map(course => ({ id: course.id, title: course.title, archivedAt: course.archivedAt }));
  }, [todayState]);

  const availableContext = useMemo<ContextChip[]>(() => {
    const courses = serverCourses.length > 0 ? serverCourses : fetchedCourses;
    const courseChips: ContextChip[] = courses.map(course => ({
      id: `course:${course.id}`,
      label: course.title,
      kind: "course",
    }));
    return [...courseChips, ...availableSources];
  }, [serverCourses, fetchedCourses, availableSources]);

  const authReady =
    mode === "agent" || (todayState?.kind !== "loggedOut" && todayState?.kind !== "error");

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
    if (!authReady) return;
    const controller = new AbortController();
    const initialRunChanged = prevInitialRunIdRef.current !== initialRunId;
    prevInitialRunIdRef.current = initialRunId;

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
    } else {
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
  }, [api, applyGuardedDetail, authReady, initialRunId]);

  // Load context picker options in the background without blocking input or run restoration.
  useEffect(() => {
    if (!authReady) return;
    const controller = new AbortController();

    void api.listSources(controller.signal).then(sources => {
      if (controller.signal.aborted) return;
      setAvailableSources(
        sources
          .filter(source => source.uploadState === "uploaded")
          .slice(0, 12)
          .map(source => ({ id: `source:${source.id}`, label: source.name, kind: "source" })),
      );
    });

    if (serverCourses.length === 0) {
      void api.listCourses(controller.signal).then(courses => {
        if (controller.signal.aborted) return;
        setFetchedCourses(courses);
      });
    }

    return () => controller.abort();
  }, [api, authReady, serverCourses.length]);

  // Poll active run every ~1.5s ONLY while queued or running; stop immediately on terminal status or 404.
  const activeRunId = activeRun?.id ?? null;
  const activeRunStatus = activeRun?.status ?? null;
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
          setAvailableSources(current => {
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
  }, [closeWorkshop, dispatching, steering]);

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

  if (mode === "today" && todayState && (todayState.kind === "loggedOut" || todayState.kind === "error")) {
    return <TodayResumeBody state={todayState} />;
  }

  const actionCards =
    mode === "today" && todayState
      ? deriveTodayActionCards(todayState, dueCardCount, {
          activities: localActivities,
          timeZone,
        })
      : [];
  const noCourses =
    mode === "today" && todayState
      ? hasNoTodayCourses(todayState) && actionCards.length === 0
      : false;
  const primaryCard = actionCards[0] ?? null;
  const secondaryCards = actionCards.slice(1, 3);
  const standaloneCardId =
    actionCards.find(card => Boolean(card.standaloneActivityId))?.standaloneActivityId ?? null;
  const resolvedStandaloneId = activeStandaloneId ?? standaloneCardId;
  const standaloneActivity =
    mode === "today" && resolvedStandaloneId
      ? localActivities.find(row => row.id === resolvedStandaloneId && !row.courseId) ?? null
      : null;
  const assistantHref = todayState?.continueItem
    ? `/opening/assistant?conversation=${encodeURIComponent(todayState.continueItem.conversationId)}`
    : "/opening/assistant";
  const todayDateText = friendlyDateLabel(new Date(), timeZone, locale);
  const todayIso = localDateKey(new Date(), timeZone);

  const hasActiveRun = Boolean(activeRun);
  const newTaskLabel = locale === "en" ? "New task" : "新任务";

  return (
    <div
      data-super-agent-workspace={mode}
      className="flex h-full min-h-0 w-full flex-col bg-bg text-text"
    >
      <div className="min-h-0 flex-1">
        <SplitView panes={workshopPanes}>
          <div className="h-full min-h-0 overflow-y-auto [scrollbar-gutter:stable]">
            <div
              className={`mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 sm:px-6 ${
                hasActiveRun ? "justify-start gap-5 py-5 sm:py-6" : "justify-center gap-6 py-8 sm:py-12"
              }`}
            >
              {/* Quiet minimalist header (or focused active-run bar with single New Task action) */}
              {hasActiveRun ? (
                <header className="flex items-center justify-between gap-3 border-b border-line/70 pb-3">
                  <div className="min-w-0">
                    {!embedded ? (
                      <h1 className="truncate text-ui-lg font-semibold tracking-[-0.015em] text-text">
                        {headerCopy.title}
                      </h1>
                    ) : (
                      <p className="truncate text-meta font-medium text-text-2">
                        {locale === "en" ? "Active task" : "当前任务"}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!embedded && mode === "agent" ? (
                      <Link
                        href="/opening/agent"
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-cap font-medium text-text-2 hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                      >
                        <History size={13} aria-hidden="true" />
                        <span>返回自由对话与材料阅读</span>
                      </Link>
                    ) : null}
                    <button
                      type="button"
                      disabled={dispatching || steering}
                      data-super-agent-new-task="true"
                      onClick={handleResetRun}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-cap font-medium text-text-2 hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45"
                    >
                      <Plus size={13} aria-hidden="true" />
                      <span>{newTaskLabel}</span>
                    </button>
                  </div>
                </header>
              ) : !embedded ? (
                <header className="flex flex-wrap items-end justify-between gap-3">
                  <div className="space-y-1">
                    <h1 className="text-hero font-semibold tracking-[-0.025em] text-text">
                      {headerCopy.title}
                    </h1>
                    {mode === "today" ? (
                      <p className="text-meta text-text-2" data-super-agent-subtitle={mode}>
                        <time dateTime={todayIso}>{todayDateText}</time>
                        <span> · {headerCopy.subtitle}</span>
                      </p>
                    ) : (
                      <p className="text-meta text-text-2" data-super-agent-subtitle={mode}>
                        {headerCopy.subtitle}
                      </p>
                    )}
                  </div>
                  {mode === "agent" ? (
                    <Link
                      href="/opening/agent"
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-cap font-medium text-text-2 hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    >
                      <History size={13} aria-hidden="true" />
                      <span>返回自由对话与材料阅读</span>
                    </Link>
                  ) : null}
                </header>
              ) : null}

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
                  inputAriaLabel={mode === "today" ? "向 AI 提问" : "消息输入"}
                  placeholder={
                    mode === "today"
                      ? "读讲义、排冲刺计划、出一组盲测题、生成候选闪卡…"
                      : "输入任何学习目标、贴一道题，或用 @ 挂载课程与资料…"
                  }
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
                  secondaryAction={
                    mode === "today"
                      ? {
                          label: "继续提问",
                          disabled: !draft.trim(),
                          title: "在右侧学习助手抽屉中继续提问",
                          onClick: () => {
                            const text = draft.trim();
                            if (!text) return;
                            openAssistantDrawer("/opening/assistant", text);
                            setDraft("");
                          },
                        }
                      : undefined
                  }
                />
                {!hasActiveRun ? (
                  <SuperAgentIntentChipsBar
                    mode={mode}
                    locale={locale}
                    ariaLabel={headerCopy.chipsAriaLabel}
                    chips={intentChips}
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

              {/* Real server-backed Today actions (hidden while an active run is focused) */}
              {!hasActiveRun && mode === "today" ? (
                noCourses ? (
                  <section
                    aria-label="开始第一门课程"
                    className="rounded-panel border border-line/80 bg-surface p-5"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <h2 className="text-ui-lg font-semibold text-text">从第一门课程开始</h2>
                        <p className="text-meta text-text-2">
                          添加正在学习的课程，把讲义、盲测与复习集中到一起。
                        </p>
                      </div>
                      <Link
                        href="/opening/courses/new"
                        data-today-primary-cta="true"
                        className="keycap-ink inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-pill bg-ink px-4 text-ui font-medium text-on-ink hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <Plus size={15} aria-hidden="true" />
                        <span>添加第一门课</span>
                      </Link>
                    </div>
                  </section>
                ) : primaryCard ? (
                  <section aria-label="今日优先行动" className="space-y-2">
                    <PrimaryActionCard
                      card={primaryCard}
                      onStandaloneClick={activityId => {
                        setActiveStandaloneId(activityId);
                        setStandaloneCtaNonce(n => n + 1);
                      }}
                    />
                    {secondaryCards.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {secondaryCards.map(card => (
                          <SecondaryActionCard key={card.id} card={card} />
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null
              ) : null}

              {/* Standalone course-free teaching activity continuation pane (mounts only on click) */}
              {!hasActiveRun && mode === "today" ? (
                <div
                  data-today-teaching-pane="true"
                  data-today-cta-focus={standaloneCtaNonce > 0 ? String(standaloneCtaNonce) : undefined}
                  className={
                    standaloneActivity && standaloneCtaNonce > 0
                      ? "rounded-panel border border-line bg-surface shadow-card"
                      : undefined
                  }
                >
                  {standaloneActivity && standaloneCtaNonce > 0 ? (
                    capabilities.teachingLoop.api && capabilities.teachingLoop.ui ? (
                      <TeachingContinueEntry
                        key={`${standaloneActivity.id}:${standaloneCtaNonce}`}
                        activity={standaloneActivity}
                        contextualTools={ctx => <CourseStudyContextTools context={ctx} />}
                        assistantHref={assistantHref}
                        timeZone={timeZone}
                        teachingCompileEnabled={teachingCompileEnabled}
                        onActivityUpdated={next =>
                          setLocalActivities(rows =>
                            rows.map(row => (row.id === next.id ? next : row)),
                          )
                        }
                      />
                    ) : (
                      <TeachingLoopTrialEmpty
                        assistantHref={assistantHref}
                        loopEnabled={capabilities.teachingLoop.api}
                        workspaceEnabled={capabilities.teachingLoop.ui}
                      />
                    )
                  ) : null}
                </div>
              ) : null}

              {/* Quiet minimal footer navigation (hidden while an active run is focused) */}
              {!hasActiveRun && mode === "today" ? (
                <nav
                  aria-label="更多学习入口"
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/60 pt-3 text-meta text-text-3"
                >
                  <Link href="/opening/courses" className="hover:text-text focus-visible:outline-none focus-visible:underline">
                    全部课程
                  </Link>
                  <Link href="/opening/review" className="hover:text-text focus-visible:outline-none focus-visible:underline">
                    复习
                  </Link>
                  <Link href="/opening/settings/planning" className="hover:text-text focus-visible:outline-none focus-visible:underline">
                    学习安排
                  </Link>
                </nav>
              ) : null}
            </div>
          </div>
        </SplitView>
      </div>
    </div>
  );
}

function PrimaryActionCard({
  card,
  onStandaloneClick,
}: {
  card: TodayActionCard;
  onStandaloneClick?: (activityId: string) => void;
}) {
  return (
    <article
      aria-label={card.articleLabel ?? card.title}
      className="flex flex-col gap-3 rounded-panel border border-line/80 bg-surface px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2 text-cap text-text-2">
          <span className="inline-flex items-center gap-1 font-medium text-accent">
            <BookOpen size={12} aria-hidden="true" />
            <span>推荐下一步</span>
          </span>
          {card.minutes ? (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock size={12} aria-hidden="true" />
              <span>约 {card.minutes} 分钟</span>
            </span>
          ) : null}
          {card.meta ? <span>· {card.meta}</span> : null}
        </div>
        <h2 className="truncate text-ui-lg font-semibold text-text">{card.title}</h2>
      </div>
      {card.standaloneActivityId ? (
        <button
          type="button"
          data-today-primary-cta={card.isPrimary ? "true" : undefined}
          onClick={() => onStandaloneClick?.(card.standaloneActivityId!)}
          className="keycap-ink inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-pill bg-ink px-4 text-ui font-medium text-on-ink hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span>{card.ctaLabel}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      ) : (
        <Link
          href={card.href}
          data-today-primary-cta="true"
          data-today-session={card.isSession ? "true" : undefined}
          className="keycap-ink inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-pill bg-ink px-4 text-ui font-medium text-on-ink hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span>{card.ctaLabel}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      )}
    </article>
  );
}

function SecondaryActionCard({ card }: { card: TodayActionCard }) {
  return (
    <Link
      href={card.href}
      className="group inline-flex max-w-full items-center gap-2 rounded-pill border border-line/80 bg-surface px-3 py-1.5 text-meta text-text-2 transition-colors duration-(--duration-micro) hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {card.kind === "review" ? (
        <Layers size={13} aria-hidden="true" className="shrink-0 text-accent" />
      ) : card.kind === "sprint" ? (
        <CalendarClock size={13} aria-hidden="true" className="shrink-0 text-accent" />
      ) : (
        <BookOpen size={13} aria-hidden="true" className="shrink-0 text-accent" />
      )}
      <span className="truncate font-medium text-text">{card.title}</span>
      <span className="shrink-0 text-cap text-text-3 group-hover:text-text-2">{card.ctaLabel}</span>
      <ArrowRight size={12} aria-hidden="true" className="shrink-0 text-text-3 group-hover:text-text" />
    </Link>
  );
}

function IntentChipGlyph({ icon, className }: { icon: IntentChipIcon; className?: string }) {
  switch (icon) {
    case "file-lock":
      return <Lock size={13} aria-hidden="true" className={className} />;
    case "calendar-clock":
      return <CalendarClock size={13} aria-hidden="true" className={className} />;
    case "cpu":
      return <Cpu size={13} aria-hidden="true" className={className} />;
    case "layers":
      return <Layers size={13} aria-hidden="true" className={className} />;
    case "pen-line":
      return <PenLine size={13} aria-hidden="true" className={className} />;
    case "compass":
      return <Compass size={13} aria-hidden="true" className={className} />;
    case "sparkles":
    default:
      return <Sparkles size={13} aria-hidden="true" className={className} />;
  }
}

function SuperAgentIntentChipsBar({
  mode,
  locale,
  ariaLabel,
  chips,
  disabled,
  onPrefill,
}: {
  mode: SuperAgentMode;
  locale: OpeningLocale;
  ariaLabel: string;
  chips: readonly SuperAgentIntentChip[];
  disabled: boolean;
  onPrefill: (prompt: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasMore = chips.length > PRIMARY_CHIP_LIMIT;
  const visibleChips = expanded || !hasMore ? chips : chips.slice(0, PRIMARY_CHIP_LIMIT);
  const moreLabel = locale === "en" ? (expanded ? "Fewer templates" : "More templates") : (expanded ? "收起模板" : "更多模板");

  return (
    <ul
      aria-label={ariaLabel}
      data-super-agent-intent-chips={mode}
      className="flex flex-wrap items-center gap-2 pt-0.5"
    >
      {visibleChips.map(chip => {
        if (chip.kind === "prefill") {
          return (
            <li key={chip.id} className="max-w-full">
              <button
                type="button"
                disabled={disabled}
                data-intent-chip-kind="prefill"
                data-intent-chip-id={chip.id}
                onClick={() => onPrefill(chip.prompt)}
                className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-pill border border-line/80 bg-surface px-3 py-1 text-left text-meta text-text-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45"
              >
                <IntentChipGlyph icon={chip.icon} className="shrink-0 text-accent" />
                <span className="truncate">{chip.label}</span>
              </button>
            </li>
          );
        }
        if (!isSafeOpeningHref(chip.href)) return null;
        return (
          <li key={chip.id} className="max-w-full">
            <Link
              href={chip.href}
              prefetch={false}
              data-intent-chip-kind="navigate"
              data-intent-chip-id={chip.id}
              className="group inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-pill border border-line/80 bg-surface-2/60 px-3 py-1 text-left text-meta font-medium text-text-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <IntentChipGlyph
                icon={chip.icon}
                className="shrink-0 text-text-2 transition-colors group-hover:text-accent"
              />
              <span className="truncate">{chip.label}</span>
              <ArrowUpRight
                size={12}
                aria-hidden="true"
                className="shrink-0 text-text-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text"
              />
            </Link>
          </li>
        );
      })}
      {hasMore ? (
        <li>
          <button
            type="button"
            aria-expanded={expanded}
            data-super-agent-more-chips="true"
            onClick={() => setExpanded(value => !value)}
            className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 py-1 text-cap font-medium text-text-3 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <span>{moreLabel}</span>
            <ChevronDown
              size={13}
              aria-hidden="true"
              className={`shrink-0 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        </li>
      ) : null}
    </ul>
  );
}
