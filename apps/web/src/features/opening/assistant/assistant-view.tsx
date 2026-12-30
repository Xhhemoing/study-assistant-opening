"use client";
import { StudyNoteComposer } from "../learning-links/study-note-composer";
import { safeRandomUUID } from "../../../lib/client-crypto";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { terminalTurnStatusForJobError, type ConversationResume, type ConversationSummary, type LearningAttempt, type ComposerPurpose, type SourceRecord, type TutorMode, type TurnRecord } from "@aistudy/contracts";
import { OpeningApiError, createOpeningApi, type JobStatusResponse, type OpeningApi, type ScopedJobLookupResponse } from "../client/api";
import { Composer, readStudyDraft, studyDraft, logicalSendFingerprint, nextClientKey, assistantContextHint, buildComposerMentionOptions, type ComposerPrivacy, type ComposerSubmit, type ComposerSubmitResult } from "./composer";
import { useOpeningCapabilities } from "../capabilities/capabilities-provider";
import { CLARIFY_FOLLOW_UP, MessageList } from "./message-list";
import { EMPTY_VERSION_STATE, reconcileVersionState, resolveVersionedMessages, selectMessageVersion, type MessageVersionState } from "./message-versions";
import { ephemeralHistoryFromMessages, messagesWithStreamingReply, resolveChatMessages, type ChatMessageView } from "./message-model";
import { queryEvidenceLinks } from "./query-evidence-links";
import { SourcePageControls } from "./source-page-controls";
import { MODEL_SETUP_HREF, formatTurnError, isDefiniteUnpersistedTurnError, isEphemeralNotSentError, pageForSubmit } from "./turn-errors";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ArrowUpRight, BookOpen, Play, Plus, ShieldCheck } from "lucide-react";
import { LoadingRows, secondaryButtonClass } from "../design/ui";
import { ResponsiveInspector } from "../design/inspector";
import {
  buildMindMapGraph,
  type ExplorableTerm,
  type LectureStep,
} from "./free-explore/exploration-parser";
import { FreeExploreSideSlot, pushDrillNode, type DrillNode } from "./free-explore/free-explore-side-slot";
import { MindScapeModal } from "./free-explore/mindscape-modal";
import { StudyCanvas } from "./study-canvas";
import { DepthScalePopover } from "./depth-scale-control";
import { VoiceTutor } from "./voice-tutor";
import { bindCanvas, canvasKey } from "./canvas-storage";
import { AgentGreeting, ExplorationEmptyState } from "./exploration-empty-state";
import { ExploreSavedDrafts } from "./explore-saved-drafts";
import { TaskContext } from "./task-context";
import { replacePromptDraft, type StudyTask } from "../planning/study-task";
import { boundConversationContextChanged, resolveBoundConversationContext } from "./bound-conversation";
import { prepareSnippetDraft, snippetSaveAvailability, type SelectedExcerpt } from "./save-snippet";
import { SaveSnippetDialog } from "./save-snippet-dialog";
import { CreateCardDialog } from "../cards/create-card-dialog";
import { UploadStrip, useUploadStripController } from "./upload-strip";
import { createMaterialOrganizationClient, type MaterialOrganization } from "../library/material-organization-client";
import {
  addSelectedSourceIds,
  membershipSourceIdsForCourse,
  resolveAssistantCourseId,
  uniqueCappedSourceIds,
} from "./course-source-selection";
import { AiReadinessChecklist } from "./ai-readiness";
import { inferComposerIntent, TUTOR_MODEL_SETUP_MESSAGE, type ThinTutorAction } from "@aistudy/domain";
import { tutorActionIntent, type TutorActionIntent } from "../learning/tutor-action-intents";
import { MaterialPracticeHandoff, BoundAttemptPracticeHandoff } from "../learning/practice-handoff";
import { nodeIdForSkillLabel } from "../learning/knowledge-node-lookup";
import { turnsWithKnownOutcome, unknownTurnQuestion, unknownTurnRecovery } from "./unknown-turn-recovery";
import { UnknownTurnNotice } from "./unknown-turn-notice";
import { shouldRefreshSources } from "../inbox/source-refresh";
import { startSourceProcessingRefresh } from "./source-processing-refresh";
import { createQuestionDraftStore } from "./question-drafts";
import { ProposalPanel } from "./proposal-panel";
import { usePendingProposals } from "./use-pending-proposals";
import { StudyIntentControls } from "../teaching/study-intent-controls";
import { LearnerStateCard } from "../teaching/learner-state-card";
import { acknowledgeStudyExposure } from "./study-exposure-ack";
import { useEmbeddedStudyConversation } from "./current-study-context";
import { pinnedStudySourceProblem, questionWithStudyContext, studyContextAnchor, studyContextReturnHref, studyConversationIdentity, type StudyConversationContext } from "./study-conversation-context";
import { createConversationReader } from "./conversation-reader";
import { conversationObjectHref } from "./conversation-links";
import { matchingMatrixTopic, matrixExerciseSkillLabel } from "@aistudy/domain";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import type { AssistantStarter } from "./assistant-starters";
import { ThinkingText } from "./ai-response";
import { createJobPoller, TERMINAL_JOB_STATUSES } from "./job-poller";
import { useJobStream, type FirstTextTiming } from "./use-job-stream";
import { TURN_WAIT_COPY, failedTurnRetry, submitFailedTurnRetry, useTurnWaitPhase, type FailedTurnRetry } from "./turn-wait";
import { TopBar, TopBarTools } from "../v3/shell/top-bar";
import { ui as v3ui } from "../v3/ui/controls";
import { StudyStage } from "./study-stage";
import { StartUploads } from "../start/start-uploads";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { GRADED_ATTEMPT_EXPLANATION_TEXT, useGradedAttemptExplanation } from "./graded-attempt-explanation";

export { createJobPoller } from "./job-poller";

export type StartNewGuard = { blocked: boolean; isBlocked: () => boolean; confirm: () => boolean };
export type UnresolvedHostedSubmission = {
  clientKey: string;
  jobId?: string;
  reason: "stop" | "unknown";
};
export type LocalSubmissionState = {
  active: { stopping: boolean; stop: () => void } | null;
  unresolvedSubmissions: readonly UnresolvedHostedSubmission[];
  clearUnresolvedSubmission: (clientKey: string) => void;
};

export type AssistantViewProps = {
  /** Presentation only; never changes course, task, source or attempt identity. */
  companion?: boolean;
  /** True while hosted in ConversationCompanionProvider's hidden parking container. */
  parked?: boolean;
  objectHref?: (href: string) => string;
  onStartNew?: () => void;
  onStartNewGuardChange?: (guard: StartNewGuard | null) => void;
  onConversationCreateStateChange?: (creating: boolean) => void;
  onLocalSubmissionStateChange?: (state: LocalSubmissionState) => void;
  onLocalStreamChange?: (streaming: boolean, conversationId: string | null) => void;
  interactionDisabled?: boolean;
  onRetainStateChange?: (state: { pending: boolean; volatile: boolean }) => void;
  isActiveConversation?: () => boolean;
  onConversationReady?: (id: string) => void;
  api?: OpeningApi;
  initialConversationId?: string | null;
  /** Drawer toolbar opens only: re-check implicit recovery without remounting drafts. */
  implicitResumeVersion?: number;
  /** Full-page restoration verifies saved context anchors before resuming a study conversation. */
  resumeBoundConversation?: boolean;
  /** Course page / shell query binding (Package B) — not only learningAttempt. */
  initialCourseId?: string | null;
  learningAttempt?: LearningAttempt;
  task?: StudyTask | null;
  initialTitle?: string;
  startFresh?: boolean;
  initialSourceIds?: string[];
  initialPage?: number | null;
  initialDraft?: string;
  handoutScope?: string;
  initialMode?: "hint" | "explain";
  /** Explicit selected content appends to this session's draft; it never sends or changes its binding. */
  promptRequest?: { id: string; text: string };
  embedded?: boolean;
  /** Agent 全页：待确认的产出与记忆放在右侧栏，而不是折叠在对话下方 */
  agent?: boolean;
  /** 当前对话变化（新建或恢复）时通知外层，用于 Agent 页同步会话列表与地址 */
  onConversationChange?: (id: string | null) => void;
  onAgentOpenImport?: () => void;
  onAgentSwitchSuper?: () => void;
  onAgentAnalyzeSources?: (payload: { sourceIds: string[]; courseId?: string; prompt?: string }) => void;
  studyContext?: StudyConversationContext;
  studyContextError?: string;
};
type Props = AssistantViewProps;

export function jobStatusHint(job: JobStatusResponse): string {
  if (job.status === "queued") return "已收到问题，马上开始…";
  if (job.status === "running") return "正在思考…";
  if (job.status === "failed") {
    // LAB-U01: a page refusal (nextAction clarify) is a Clarify follow-up, not a failure.
    if (terminalTurnStatusForJobError(job.error) === "clarify") return job.error?.message ?? CLARIFY_FOLLOW_UP;
    return job.error?.message ? `这次没有得到回答：${job.error.message}` : "这次没有得到回答，可以再试一次。";
  }
  if (job.status === "cancelled") return "已停止这次回答。";
  if (job.status === "outcome_unknown") {
    return "还不确定这次是否答完，不会自动再问一次。";
  }
  return "";
}

export type PendingJobDiscovery =
  | { kind: "none" }
  | { kind: "unavailable"; message: string }
  | { kind: "active"; activeJobId: string; pending: true; hint: string }
  | { kind: "unknown"; pending: false; hint: string };

/** Null is no pending job. A lookup error must stay unavailable, not empty. */
function matchesDeferredStopJob(
  job: ScopedJobLookupResponse | null,
  stop: { clientKey: string; jobId?: string },
): boolean {
  if (!job) return false;
  if (typeof job.clientKey === "string") return job.clientKey === stop.clientKey;
  return stop.jobId !== undefined && job.id === stop.jobId;
}

export function pendingJobDiscoveryState(
  result: { ok: true; job: JobStatusResponse | null } | { ok: false; error: unknown },
): PendingJobDiscovery {
  if (!result.ok) {
    const message = result.error instanceof Error ? result.error.message : "服务暂时不可用";
    return { kind: "unavailable", message };
  }
  if (!result.job) return { kind: "none" };
  if (result.job.status === "outcome_unknown") {
    return { kind: "unknown", pending: false, hint: jobStatusHint(result.job) };
  }
  if (result.job.status !== "queued" && result.job.status !== "running") {
    return { kind: "none" };
  }
  return {
    kind: "active",
    activeJobId: result.job.id,
    pending: true,
    hint: jobStatusHint(result.job),
  };
}

export function pageIntentValue(currentPage: string): number | null {
  try {
    return pageForSubmit(currentPage) ?? null;
  } catch {
    return null;
  }
}

export { assistantContextHint, buildComposerMentionOptions };

/** Notice when server auto-filled/narrowed sources (Package C). Empty/omitted → no hint. */
export function autoSelectSourcesNotice(effectiveSourceIds: readonly string[] | undefined | null): string | null {
  const n = effectiveSourceIds?.length ?? 0;
  if (n <= 0) return null;
  return `已按问题自动选入 ${n} 份课程材料`;
}

/**
 * Apply server-echoed effectiveSourceIds: unique capped list + notice.
 * Trust only the server field; do not fabricate ids.
 */
export function applyEffectiveSourceIds(
  effectiveSourceIds: readonly string[] | undefined | null,
): { sourceIds: string[] | null; notice: string | null } {
  if (!effectiveSourceIds?.length) {
    return { sourceIds: null, notice: null };
  }
  const sourceIds = uniqueCappedSourceIds(effectiveSourceIds);
  return {
    sourceIds,
    notice: autoSelectSourcesNotice(sourceIds),
  };
}

const TUTOR_ACTION_LABELS: Record<ThinTutorAction["kind"], string> = {
  clarify: "选择材料或页码",
  guided: "开始引导提示",
  worked_example: "看完整例题",
  independent_variant: "独立做变式题",
  delayed_retest: "查看待确认补测",
};

export function tutorActionLabel(kind: ThinTutorAction["kind"]): string {
  return TUTOR_ACTION_LABELS[kind];
}

/** Chip prefill text per action kind; sent only after the user confirms. */
export function presetPromptForMode(mode: "hint" | "explain"): string {
  return mode === "hint"
    ? "请只给下一步提示，不要直接给完整答案。"
    : "请给一道完整例题讲解，并标明材料依据。";
}
const replyPrompts = {
  explain: "请直接完整讲解刚才的问题，写出推导和每一步的理由。不要反问，也不要在结尾追问。",
  rephrase: "我没懂，换个讲法。沿用刚才的问题，用一个具体例子只讲最容易卡住的那一步，先别给完整答案。",
  practice: "我想自己试一道。沿用刚才的知识点，换一个关键条件。只给题目，写清已知条件和一个问题。解法和验算都留给我，不提示方法，不要给答案，等我作答。",
};

export function practiceTopic(messages: readonly Pick<ChatMessageView,"text"|"role"|"systemQuery">[]) {
  for (let i = messages.length - 1; i >= 0; --i) {
    const turn = messages[i]!;
    if (turn.systemQuery) break;
    if (turn.role !== "user") continue;
    const text = turn.text.split("\n\n我的问题：\n").at(-1)!.trim();
    if (!Object.values(replyPrompts).includes(text)) return matchingMatrixTopic(text);
  }
}

export function messagesForChatBranch(saved: ChatMessageView[], ephemeral: ChatMessageView[], privacy: ComposerPrivacy): ChatMessageView[] {
  return privacy === "ephemeral" ? ephemeral : saved;
}

export function appendEphemeralResponseIfActive(
  current: ChatMessageView[],
  input: {
    clientKey: string;
    text: string;
    /** Selected materials for this turn — drives hadMaterialContext / general badge. */
    sourceIds?: readonly string[];
    mode?: ChatMessageView["mode"];
    streamed?: boolean;
    output: {
      requestId: string | null;
      text: string;
      historyDiscarded?: boolean;
      provenanceId?: string | null;
      citations?: ChatMessageView["citations"];
      systemQuery?: import("@aistudy/contracts").SystemQueryReceipt;
    };
  },
  signal: AbortSignal,
): ChatMessageView[] {
  if (signal.aborted) return current;
  const citations = [...(input.output.citations ?? [])];
  const hadMaterialContext = !input.output.systemQuery && (input.sourceIds?.length ?? 0) > 0;
  return [...(input.output.historyDiscarded ? [] : current),
    { id: `ephemeral-user-${input.clientKey}`, role: "user", text: input.text, citations: [], citationLabels: [], origin: "ephemeral", provenanceId: input.output.provenanceId ?? null, systemQuery: Boolean(input.output.systemQuery) },
    {
      id: `ephemeral-assistant-${input.output.requestId ?? input.clientKey}`,
      role: "assistant",
      text: input.output.text,
      citations,
      citationLabels: citations.map((citation) => citation.label),
      status: "complete",
      mode: input.mode,
      origin: "ephemeral",
      provenanceId: input.output.provenanceId ?? null,
      systemQuery: Boolean(input.output.systemQuery),
      queryEvidenceLinks: queryEvidenceLinks(input.output.systemQuery),
      hadMaterialContext,
      streamed: input.streamed,
    },
  ];
}

export function learningAttemptTurnContext(attempt?: LearningAttempt) {
  return attempt ? { learningSessionId: attempt.sessionId, attemptId: attempt.id } : {};
}

export function shouldLoadConversationList(learningAttempt?: LearningAttempt): boolean {
  return !learningAttempt;
}

export function shouldRefreshCurrentConversation(learningAttempt: LearningAttempt | undefined, conversationId: string | null): boolean {
  return Boolean(learningAttempt && conversationId);
}

export function canReuseAssistantConversation(
  conversationId: string | null,
  learningAttempt?: LearningAttempt,
  resume?: ConversationResume | null,
  boundCourseId?: string | null,
): boolean {
  if (!conversationId) return false;
  if (learningAttempt) {
    return resume === null || resume === undefined || resume.courseId === learningAttempt.courseId;
  }
  if (boundCourseId && resume) {
    return resume.courseId === boundCourseId;
  }
  return true;
}

export function conversationForAssistant(
  listed: readonly ConversationSummary[],
  initialConversationId: string | null,
  attemptCourseId?: string,
): ConversationSummary | null {
  const eligible = attemptCourseId ? listed.filter((row) => row.courseId === attemptCourseId) : listed;
  return eligible.find((row) => row.id === initialConversationId) ?? eligible[0] ?? null;
}

export function selectionForResumedConversation(resume: ConversationResume, attempt?: LearningAttempt, entry?: { sourceIds: string[]; currentPage: number | null }) {
  if (attempt) return { sourceIds: attempt.sourceIds, currentPage: null };
  if (entry?.sourceIds.length) return entry;
  return { sourceIds: resume.sourceIds, currentPage: resume.currentPage ?? null };
}

export function assistantContextScope(context?: StudyConversationContext): string {
  return JSON.stringify([studyConversationIdentity(context), context?.purpose ?? "learning_help"]);
}

export { boundConversationContextChanged } from "./bound-conversation";

export function AssistantView(props: Props) {
  const identity = `${assistantContextScope(props.studyContext)}:${props.initialCourseId ?? ""}:${props.initialConversationId ?? ""}:${[...(props.initialSourceIds ?? [])].sort().join(",")}:${props.initialPage ?? ""}:${JSON.stringify(props.learningAttempt ? [props.learningAttempt.id, props.learningAttempt.sessionId, props.learningAttempt.courseId, props.learningAttempt.itemVersionId, props.learningAttempt.observationId, props.learningAttempt.historyRevision, props.learningAttempt.contextAnchor] : null)}`;
  return <AssistantWorkspace key={identity} {...props} />;
}
function AssistantWorkspace({ api: apiProp, initialConversationId = null, implicitResumeVersion, resumeBoundConversation = false, initialCourseId: courseIdProp = null, learningAttempt, task, initialTitle,
  startFresh = false, initialSourceIds: sourceIdsProp = [], initialPage: pageProp = null, initialDraft = "", handoutScope, initialMode, promptRequest, embedded = false, agent = false, onConversationChange,
  onConversationReady, companion = false, parked = false, objectHref: providedObjectHref, onStartNew, onStartNewGuardChange, onConversationCreateStateChange, onLocalSubmissionStateChange, onLocalStreamChange, onRetainStateChange, isActiveConversation, interactionDisabled = false, studyContext, studyContextError, onAgentOpenImport, onAgentSwitchSuper, onAgentAnalyzeSources }: Props) {
  const gradedExplanation = useGradedAttemptExplanation(learningAttempt);
  const gradedGuard = useRef(gradedExplanation);
  gradedGuard.current = gradedExplanation;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const capabilities = useOpeningCapabilities();
  const systemQueryAvailable = capabilities.systemQuery;
  const initialCourseId = studyContext?.courseId ?? courseIdProp;
  const entrySourceKey = sourceIdsProp.join(",");
  const initialSourceIds = useMemo(() => {
    const suppliedIds = entrySourceKey ? entrySourceKey.split(",") : [];
    return studyContext?.sourceId ? addSelectedSourceIds([studyContext.sourceId], suppliedIds) : suppliedIds;
  }, [studyContext?.sourceId, entrySourceKey]);
  const initialPage = studyContext?.page ?? pageProp;
  const api = useMemo(() => apiProp ?? createOpeningApi(), [apiProp]);
  const [conversationId, setConversationIdState] = useState<string | null>(
    learningAttempt && !resumeBoundConversation ? null : initialConversationId,
  );
  const objectHref = useCallback((href: string) => providedObjectHref
    ? providedObjectHref(href)
    : conversationObjectHref(href, conversationId), [providedObjectHref, conversationId]);
  const boundResumeContext = useRef(studyContext);
  boundResumeContext.current = studyContext;
  const resumeBoundConversationRef = useRef(resumeBoundConversation);
  resumeBoundConversationRef.current = resumeBoundConversation;
  const deferredResumeSeq = useRef(0);
  const verifiedResumeSeq = useRef(0);
  const deferredRefreshController = useRef<AbortController | null>(null);
  const [deferredRefreshPending, setDeferredRefreshPending] = useState(false);
  const deferredRefreshPendingRef = useRef(false);
  const conversationIdRef = useRef(conversationId);
  const conversationChange = useRef(onConversationChange);
  conversationChange.current = onConversationChange;
  const setConversationId = useCallback((id: string | null) => {
    const changed = conversationIdRef.current !== id;
    conversationIdRef.current = id;
    setConversationIdState(id);
    if (changed) conversationChange.current?.(id);
  }, []);
  const conversationReader = useMemo(() => createConversationReader(api), [api]);
  const [resume, setResume] = useState<ConversationResume | null>(null);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const sourceRequestSequence = useRef(0);
  const sourceRefresh = useRef<ReturnType<typeof startSourceProcessingRefresh> | null>(null);
  const [sourceRefreshError, setSourceRefreshError] = useState(false);
  const [organizationError, setOrganizationError] = useState(false);
  const [organization, setOrganization] = useState<MaterialOrganization | null>(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>(learningAttempt?.sourceIds ?? initialSourceIds);
  const [sourceSelection, setSourceSelection] = useState<"auto" | "selected" | "none" | null>(null);
  const materialMode = sourceSelection ?? (selectedSourceIds.length ? "selected" : "auto");
  const requestSourceIds = materialMode === "selected" ? selectedSourceIds : [];
  const [currentPage, setCurrentPage] = useState(initialPage == null ? "" : String(initialPage));
  const [contextEdited, setContextEdited] = useState(false);
  const [turns, setTurns] = useState<TurnRecord[]>([]);
  const diagnostics = useDiagnosticsEnabled();
  const [purposePrefill, setPurposePrefill] = useState<{ purpose: ComposerPurpose; nonce: number } | null>(null);
  const [supportPurpose, setSupportPurpose] = useState(studyContext?.purpose ?? "learning_help");
  useEffect(() => { for (const turn of turns) if (turn.exposureReceipt) void acknowledgeStudyExposure(turn.exposureReceipt).catch(() => undefined); }, [turns]);
  const [draft, setDraftState] = useState(initialDraft);
  const branchDrafts = useRef({ saved: initialDraft, ephemeral: "" });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [aiBlocked, setAiBlocked] = useState(true);
  const [pending, setPending] = useState(false);
  const [verifyingSource, setVerifyingSource] = useState(false);
  const verifyingSourceRef = useRef(false);
  const [composerUploadPending, setUploadPending] = useState(false);
  const [contextUploadPending, setContextUploadPending] = useState(false);
  const uploadPending = composerUploadPending || contextUploadPending;
  /** A stalled retry waits for the confirmed cancelled turn before resending. */
  const [queuedRetry, setQueuedRetry] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const [pendingStopRecovery, setPendingStopRecovery] = useState(false);
  const [reload, setReload] = useState(0);
  const [contextOpen, setContextOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [teachingOpen, setTeachingOpen] = useState(false);
  const [coveredReply, setCoveredReply] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [stoppingSaved, setStoppingSaved] = useState(false);
  const [pendingHint, setPendingHint] = useState("");
  /** Package C: dismissible / cleared on next submit when server echoes effectiveSourceIds. */
  const [autoSelectNotice, setAutoSelectNotice] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<ComposerPrivacy>("saved");
  const submissionLock = useRef<symbol | null>(null);
  const localEphemeralInFlight = useRef(false);
  const deferredActiveJob = useRef<string | null>(null);
  const submitClocks = useRef(new Map<string, number>());
  const [firstTextTiming, setFirstTextTiming] = useState<FirstTextTiming | null>(null);
  const [waitRequestKey, setWaitRequestKey] = useState<string | null>(null);
  const { reply: streamingReply, cancel: cancelJobStream } = useJobStream(privacy === "saved" ? activeJobId : null, conversationId, firstTextTiming);
  const draftStore = useMemo(() => createQuestionDraftStore(), []);
  const observedTurns = useRef<readonly TurnRecord[]>([]);
  const observedFailure = useRef<{ id: string; at: number } | null>(null);
  const implicitFresh = useRef(false);
  const retainForImplicitResume = useRef(false);
  retainForImplicitResume.current = privacy !== "saved" || Boolean(draft.trim()) || uploadPending || pending || Boolean(queuedRetry)
    || sourceSelection !== null || contextEdited || Boolean(learningAttempt || studyContext?.activityId || studyContext?.attemptId);
  const [draftUnavailable, setDraftUnavailable] = useState(false);
  const draftScopeFor = (id: string | null) => handoutScope && !id ? "handout:" + handoutScope : `${assistantContextScope(studyContext)}:${initialCourseId ?? ""}:${id ?? ""}:${[...initialSourceIds].sort().join(",")}:${initialPage ?? ""}:${learningAttempt?.id ?? ""}`;
  const draftScope = draftScopeFor(learningAttempt ? initialConversationId : conversationId ?? initialConversationId);
  useEmbeddedStudyConversation(embedded && privacy === "saved" && !studyContextError ? studyContext : undefined, conversationId);
  const canvasScope = privacy === "saved" ? conversationId ?? draftScope : null;
  const [createdForCanvas, setCreatedForCanvas] = useState<string | null>(null);
  const draftScopeRef = useRef(draftScope);
  const previousDraftScope = useRef(draftScope);
  draftScopeRef.current = draftScope;
  const draftEdited = useRef(false);
  const untouchedSuggestion = useRef<string | null>(null);
  const preserveEntrySelection = useRef(true);
  const setDraft = useCallback((text: string) => {
    untouchedSuggestion.current = null;
    draftEdited.current = true;
    setDraftState(text);
    draftRef.current = text;
    if (privacy === "saved") draftStore.write(draftScopeRef.current, text);

    setDraftUnavailable(draftStore.unavailable);
  }, [draftStore, privacy]);
  useEffect(() => {
    if (previousDraftScope.current === draftScope) return;
    if (privacy === "saved") {
      // An implicitly selected history may already own a draft. Do not replace it
      // with the empty start editor before the restoration effect gets to read it.
      const saved = !draftEdited.current && !draftRef.current.trim() ? draftStore.read(draftScope) : null;
      // A failed read leaves both scopes unknown. Even if writes still work,
      // neither overwrite the target nor remove the previous scope automatically.
      if (saved === null && draftStore.unavailable) { setDraftUnavailable(true); return; }
      if (saved !== null) { setDraftState(saved); draftRef.current = saved; branchDrafts.current.saved = saved; }
      else draftStore.write(draftScope, draftRef.current);
      if (isActiveConversation?.() !== false) draftStore.remove(previousDraftScope.current);
    }
    previousDraftScope.current = draftScope;
  }, [draftScope, draftStore, privacy, isActiveConversation]);
  useEffect(() => {
    if (draftEdited.current) return;
    const saved = draftStore.read(draftScope);
    if (saved !== null && (!handoutScope || (saved.trim() && saved !== initialDraft && window.confirm("这道题还有未发送的草稿。恢复上次的内容？取消将使用本次提问。")))) {
      setDraftState(saved); draftRef.current = saved; branchDrafts.current.saved = saved;
    }
    setDraftUnavailable(draftStore.unavailable);
  }, [draftScope, draftStore, handoutScope, initialDraft]);
  const lastPromptRequest = useRef<string | null>(null);
  useEffect(() => {
    if (!promptRequest || lastPromptRequest.current === promptRequest.id) return;
    lastPromptRequest.current = promptRequest.id;
    const current = draftRef.current;
    setDraft(current ? `${current}\n\n${promptRequest.text}` : promptRequest.text);
  }, [promptRequest?.id, promptRequest?.text, setDraft]);
  function changePrivacy(next: ComposerPrivacy) {
    if (next === privacy) return;
    setModePrefill(null); setPurposePrefill(null);
    branchDrafts.current[privacy] = draftRef.current;
    const restored = branchDrafts.current[next];
    setPrivacy(next); setDraftState(restored); draftRef.current = restored; draftEdited.current = true;
    if (next === "saved") draftStore.write(draftScope, restored);
    setDraftUnavailable(draftStore.unavailable);
  }
  const [ephemeralMessages, setEphemeralMessages] = useState<ChatMessageView[]>([]);
  const [ephemeralPendingMessages, setEphemeralPendingMessages] = useState<ChatMessageView[]>([]);
  const [ephemeralPrivacyEpoch, setEphemeralPrivacyEpoch] = useState<number>();
  const [snippetDraft, setSnippetDraft] = useState<ReturnType<typeof prepareSnippetDraft>>(null);
  const [cardDraft, setCardDraft] = useState<ReturnType<typeof prepareSnippetDraft>>(null);
  const [tutorActions, setTutorActions] = useState<ThinTutorAction[]>([]);
  const [tutorActionError, setTutorActionError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const [modePrefill, setModePrefill] = useState<{ mode: TutorMode; nonce: number; fromSpeech?: boolean } | null>(initialMode ? { mode: initialMode, nonce: 1 } : null);
  const modePrefillNonceRef = useRef(0);
  const [unknownJob, setUnknownJob] = useState<JobStatusResponse | null>(null);
  const [versionStateByKey, setVersionStateByKey] = useState<Record<string, MessageVersionState>>({});
  const [showAllVersions, setShowAllVersions] = useState(false);
  const [recoveryNow, setRecoveryNow] = useState(Date.now);
  const [retryDraftVersion, setRetryDraftVersion] = useState(0);
  const draftId = useId();
  const unknownRecovery = unknownTurnRecovery(unknownJob, recoveryNow);
  const waitingForUnknown = unknownRecovery !== null && !unknownRecovery.canRetry;
  const recoveredTurns = useMemo(() => turnsWithKnownOutcome(turns, unknownJob), [turns, unknownJob]);
  const localRecoveryActive = useRef(false);
  localRecoveryActive.current = pending || Boolean(queuedRetry || unknownJob);
  const retryQuestion = unknownTurnQuestion(recoveredTurns);

  useEffect(() => () => {
    conversationReader.cancel();
    abortRef.current?.abort();
    deferredRefreshController.current?.abort();
    deferredRefreshController.current = null;
    deferredRefreshPendingRef.current = false;
    onLocalSubmissionStateChangeRef.current?.({ active: null, unresolvedSubmissions: [], clearUnresolvedSubmission: () => {} });
  }, [conversationReader]);

  useEffect(() => {
    if (!unknownJob) return;
    const update = () => setRecoveryNow(Date.now());
    const readyAt = unknownTurnRecovery(unknownJob, Date.now())?.readyAt ?? Date.now();
    update();
    const timer = window.setTimeout(update, Math.max(0, readyAt - Date.now()));
    document.addEventListener("visibilitychange", update);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", update); };
  }, [unknownJob]);

  const refreshSources = useCallback(async () => {
    const sequence = ++sourceRequestSequence.current;
    const records = await api.listSources();
    if (sequence === sourceRequestSequence.current) { setSources(records); setSourceRefreshError(false); }
  }, [api]);
  const sourcesProcessing = shouldRefreshSources(sources);
  useEffect(() => {
    if (!sourcesProcessing) return;
    let sequence = 0;
    const controller = startSourceProcessingRefresh({
      read: () => { sequence = ++sourceRequestSequence.current; return api.listSources(); },
      accept: records => {
        if (sequence !== sourceRequestSequence.current) return false;
        setSources(records); setSourceRefreshError(false); return true;
      },
      onError: () => { if (sequence === sourceRequestSequence.current) setSourceRefreshError(true); },
    });
    sourceRefresh.current = controller;
    return () => { controller.stop(); if (sourceRefresh.current === controller) sourceRefresh.current = null; };
  }, [api, sourcesProcessing]);

  const refreshOrganization = useCallback(async () => {
    // Client-side membership until Data exposes listReadySourceIdsForCourse on the web API.
    try {
      setOrganization(await createMaterialOrganizationClient().read()); setOrganizationError(false);
    } catch {
      setOrganization(null); setOrganizationError(true);
    }
  }, []);

  const boundCourseId = resolveAssistantCourseId({
    learningAttemptCourseId: learningAttempt?.courseId,
    resumeCourseId: resume?.courseId,
    initialCourseId,
  });
  const membershipIds = useMemo(
    () => membershipSourceIdsForCourse(organization, boundCourseId),
    [organization, boundCourseId],
  );


  const handleUploaded = useCallback(async (savedSourceIds?: string[], knownSources?: SourceRecord[]) => {
    if (knownSources?.length) setSources(current => [...current, ...knownSources.filter(record => !current.some(item => item.id === record.id))]);
    if (savedSourceIds?.length) { setSourceSelection("selected"); setSelectedSourceIds(current => addSelectedSourceIds(current, savedSourceIds)); }
    try { await refreshSources(); } catch { setSourceRefreshError(true); }
    await refreshOrganization();
  }, [refreshOrganization, refreshSources]);

  const refreshTutorActions = useCallback(async () => {
    if (!learningAttempt) {
      setTutorActions([]);
      setTutorActionError("");
      return;
    }
    setTutorActionError("");
    try {
      let nodeId: string | null = null;
      try {
        const knowledge = await api.getCourseKnowledge(learningAttempt.courseId);
        nodeId = nodeIdForSkillLabel(knowledge.snapshot, learningAttempt.skillLabel);
      } catch {
        nodeId = null;
      }
      const result = await api.listTutorActions({
        courseId: learningAttempt.courseId,
        skillLabel: learningAttempt.skillLabel,
        sessionId: learningAttempt.sessionId,
        nodeId,
      });
      setTutorActions(result);
    } catch (err) {
      setTutorActionError(userFacingMessage(err, "无法读取推荐动作"));
    }
  }, [api, learningAttempt]);

  const refreshConversation = useCallback(
    async (id: string, signal?: AbortSignal, retryOnUnavailable = false, implicitLastActivityAt?: string) => {
      const seqAtRead = deferredResumeSeq.current;
      const guard = gradedGuard.current;
      if (guard.receipt) await guard.authorize();
      const snapshot = await conversationReader.read(id, signal);
      if (!snapshot) return false;
      if (guard.receipt) {
        await guard.authorize();
        // The existing GET exposes conversation turns, not a clientKey lookup. Never
        // substitute a different attempt's history for the saved operation.
        if (snapshot.resume.conversationId !== id || snapshot.turns.some(turn => turn.conversationId !== id
          || turn.contextAnchor?.attemptId !== learningAttempt?.id
          || turn.contextAnchor?.itemVersionId !== learningAttempt?.itemVersionId)) {
          throw new Error("原讲解的题目绑定无法验证，已停止恢复。");
        }
      }
      const { resume: nextResume, turns: nextTurns, pending: discovery } = snapshot;
      if (resumeBoundConversationRef.current) {
        const prepared = boundResumeContext.current;
        const verified = resolveBoundConversationContext(nextTurns, prepared, {
          allowMixedHistoryAsOrdinary: !prepared,
        });
        verifiedResumeSeq.current = Math.max(verifiedResumeSeq.current, seqAtRead);
        if (verified.error || boundConversationContextChanged(verified.context, prepared)) {
          setPendingStopRecovery(false);
          setError(verified.error ?? "这段对话的提问背景刚刚变化，请重新打开后再继续。");
          setRecoveryRequired(true);
          return true;
        }
      } else {
        verifiedResumeSeq.current = Math.max(verifiedResumeSeq.current, seqAtRead);
      }
      const last = nextTurns.at(-1);
      if (guard.receipt && !last) {
        setPendingHint("原对话暂未读到这次提问，暂时无法确认是否已收到；为避免重复收费，不会自动重发。");
      }
      const previous = observedTurns.current.at(-1);
      if (last?.status === "failed" && last.id === previous?.id && previous.status === "pending") {
        observedFailure.current = { id: last.id, at: Date.now() };
      }
      observedTurns.current = nextTurns;
      // Summary updatedAt is the last submitted activity, not a server termination time.
      // A terminal transition observed here supplies a later lower bound for long jobs.
      const activityAt = Math.max(Date.parse(implicitLastActivityAt ?? ""), Date.parse(last?.createdAt ?? ""),
        observedFailure.current && observedFailure.current.id === last?.id ? observedFailure.current.at : 0);
      if (implicitLastActivityAt && last?.role === "assistant" && last.status === "failed"
        && discovery.kind === "ready" && !discovery.job && Date.now() - activityAt > 10 * 60 * 1000
        && !retainForImplicitResume.current && !submissionLock.current && !localRecoveryActive.current
        && !draftStore.read(draftScopeFor(id))?.trim() && !draftStore.unavailable) {
        implicitFresh.current = true;
        setConversationId(null); setResume(null); setTurns([]); setActiveJobId(null); setPending(false);
        setUnknownJob(null); setPendingHint(""); setRecoveryRequired(false);
        setSelectedSourceIds(initialSourceIds); setCurrentPage(initialPage == null ? "" : String(initialPage));
        return false;
      }
      if ((learningAttempt && nextResume.courseId !== learningAttempt.courseId)
        || (initialCourseId && !learningAttempt && nextResume.courseId !== initialCourseId)) {
        setConversationId(null); setResume(null); setTurns([]);
        return false;
      }
      setResume(nextResume);
      setTurns(nextTurns);
      window.dispatchEvent(new Event("opening:conversations-changed"));
      const restoredSelection = selectionForResumedConversation(nextResume, learningAttempt, preserveEntrySelection.current ? { sourceIds: initialSourceIds, currentPage: initialPage } : undefined);
      if (learningAttempt || restoredSelection.sourceIds.length > 0) {
        setSelectedSourceIds(restoredSelection.sourceIds);
      }
      if (!learningAttempt && restoredSelection.currentPage != null) {
        setCurrentPage(String(restoredSelection.currentPage));
      }
      const savedPreAck = Boolean(savedSubmission.current && !savedSubmission.current.acknowledged);
      if (discovery.kind === "changed") {
        deferredActiveJob.current = null;
        setUnknownJob(null);
        setActiveJobId(null);
        if (!localEphemeralInFlight.current && !savedPreAck) setPending(false);
        setRecoveryRequired(true);
        setPendingHint("对话刚刚发生变化，请重新读取后再恢复提问。");
        return true;
      }
      if (discovery.kind === "unavailable") {
        const discovered = pendingJobDiscoveryState({ ok: false, error: discovery.error });
        if (discovered.kind === "unavailable") {
          setPendingHint(`尚未确认是否有进行中的回答：${discovered.message}`);
          setRecoveryRequired(true);
          if (retryOnUnavailable) throw discovery.error;
        }
        return true;
      }
      const pendingJob = discovery.job;
      const deferredStop = pendingStop.current?.conversationId === id ? pendingStop.current : null;
      setRecoveryRequired(false);
      setUnknownJob(pendingJob?.status === "outcome_unknown" ? pendingJob : null);
      setRecoveryNow(Date.now());
      const discovered = pendingJobDiscoveryState({ ok: true, job: pendingJob });
      if (deferredStop) {
        if (discovered.kind === "active" && matchesDeferredStopJob(pendingJob, deferredStop)) {
          setActiveJobId(null);
          setPending(false);
          await stopSavedJobRef.current(discovered.activeJobId, id, { fromDeferredStop: true });
          return true;
        }
        // Resolve deferred Stop authoritatively via ?clientKey= so interleaved multi-tab
        // turns or unfiltered responses can never clear an unresolved Stop or cancel Tab B.
        let scopedJob: ScopedJobLookupResponse | null;
        try {
          scopedJob = await api.getPendingJob(id, signal, { clientKey: deferredStop.clientKey });
        } catch (scopedError) {
          if (signal?.aborted) return false;
          const unavailable = pendingJobDiscoveryState({ ok: false, error: scopedError });
          if (unavailable.kind === "unavailable") {
            setPendingHint(`尚未确认是否有进行中的回答：${unavailable.message}`);
          }
          setActiveJobId(null);
          setPending(false);
          setRecoveryRequired(true);
          setPendingStopRecovery(true);
          return true;
        }
        if (signal?.aborted) return false;
        if (matchesDeferredStopJob(scopedJob, deferredStop)) {
          const scopedStatus = scopedJob!.status;
          if (scopedStatus === "queued" || scopedStatus === "running") {
            setActiveJobId(null);
            setPending(false);
            await stopSavedJobRef.current(scopedJob!.id, id, { fromDeferredStop: true });
            return true;
          }
          if (scopedStatus === "succeeded" || scopedStatus === "failed" || scopedStatus === "cancelled") {
            // Positively confirmed terminal in opening_tutor_jobs for this exact clientKey.
            pendingStop.current = null;
            setPendingStopRecovery(false);
            publishLocalSubmissionStateRef.current();
            try {
              const refreshedTurns = await api.listTurns(id, signal);
              if (signal?.aborted) return false;
              const turnsValid = !guard.receipt || !refreshedTurns.some(turn => turn.conversationId !== id
                || turn.contextAnchor?.attemptId !== learningAttempt?.id
                || turn.contextAnchor?.itemVersionId !== learningAttempt?.itemVersionId);
              if (turnsValid) {
                observedTurns.current = refreshedTurns;
                setTurns(refreshedTurns);
              }
            } catch {
              if (signal?.aborted) return false;
            }
          }
          // outcome_unknown leaves pendingStop armed so recovery stays explicit.
        }
      }
      const remainingStop = pendingStop.current?.conversationId === id ? pendingStop.current : null;
      if (remainingStop) {
        // Keep pendingStop armed and do not adopt another tab's active stream over an unresolved Stop.
        setActiveJobId(null);
        setPending(false);
        setRecoveryRequired(true);
        setPendingStopRecovery(true);
        setPendingHint(discovered.kind === "unknown" ? discovered.hint : "尚未确认发送结果，请重新读取对话。");
      } else if (localEphemeralInFlight.current) {
        setActiveJobId(null);
        if (discovered.kind === "active") {
          deferredActiveJob.current = discovered.activeJobId;
          setPendingHint(discovered.hint);
        } else {
          deferredActiveJob.current = null;
          if (discovered.kind === "unknown") {
            setPendingHint(discovered.hint);
          } else if (!guard.receipt || observedTurns.current.length) {
            setPendingHint("");
          }
        }
      } else if (discovered.kind === "active") {
        deferredActiveJob.current = null;
        setActiveJobId(discovered.activeJobId);
        setPending(discovered.pending);
        setPendingHint(discovered.hint);
      } else if (discovered.kind === "unknown") {
        deferredActiveJob.current = null;
        setActiveJobId(null);
        if (!(savedSubmission.current && !savedSubmission.current.acknowledged)) setPending(false);
        setPendingHint(discovered.hint);
      } else {
        deferredActiveJob.current = null;
        setActiveJobId(null);
        if (!(savedSubmission.current && !savedSubmission.current.acknowledged)) setPending(false);
        if (!guard.receipt || observedTurns.current.length) {
          setPendingHint("");
        }
      }
      return true;
    },
    [api, conversationReader, draftStore, initialCourseId, initialSourceIds, initialPage, learningAttempt, resumeBoundConversation, setConversationId],
  );
  const refreshConversationRef = useRef(refreshConversation);
  refreshConversationRef.current = refreshConversation;
  const reconcileDeferredResume = useCallback((id: string | null) => {
    if (deferredResumeSeq.current <= verifiedResumeSeq.current || !mounted.current || !id) return;
    deferredRefreshController.current?.abort();
    const controller = new AbortController();
    deferredRefreshController.current = controller;
    deferredRefreshPendingRef.current = true;
    setDeferredRefreshPending(true);
    void (async () => {
      try {
        await refreshConversationRef.current(id, controller.signal);
      } catch (reconcileError) {
        if (mounted.current && !controller.signal.aborted) {
          setPendingStopRecovery(false);
          setError(userFacingMessage(reconcileError, "加载失败"));
          setRecoveryRequired(true);
        }
      } finally {
        if (deferredRefreshController.current === controller) {
          deferredRefreshController.current = null;
          deferredRefreshPendingRef.current = false;
          if (mounted.current) setDeferredRefreshPending(false);
        }
      }
    })();
  }, []);
  const reconcileDeferredResumeRef = useRef(reconcileDeferredResume);
  reconcileDeferredResumeRef.current = reconcileDeferredResume;


  useEffect(() => {
    // A reopened parked session with a local saved submission still awaiting server ack
    // reconciles once submitTurn settles; never overwrite its pending/Stop state mid-flight.
    if (savedSubmission.current && !savedSubmission.current.acknowledged && conversationIdRef.current && (!initialConversationId || conversationIdRef.current === initialConversationId)) {
      deferredResumeSeq.current += 1;
      return;
    }
    verifiedResumeSeq.current = deferredResumeSeq.current;
    deferredRefreshController.current?.abort();
    deferredRefreshController.current = null;
    deferredRefreshPendingRef.current = false;
    setDeferredRefreshPending(false);
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true); setError(""); setRecoveryRequired(false);
    (async () => {
      try {
        await Promise.all([refreshSources(), refreshOrganization(), refreshTutorActions()]);
        if (cancelled) return;
        if (initialConversationId && (!learningAttempt || resumeBoundConversation)) {
          setConversationId(initialConversationId);
          await refreshConversation(initialConversationId, controller.signal);
          return;
        }
        // Creating the first conversation updates this ref without restarting initialization.
        const currentId = conversationIdRef.current;
        const implicitRecovery = implicitResumeVersion !== undefined && !initialConversationId && !startFresh
          && !learningAttempt && !studyContext?.activityId && !studyContext?.attemptId && !initialSourceIds.length;
        if (implicitRecovery && currentId) {
          // Local submit/preflight may not have reached the server yet. Preserve
          // its identity and polling rather than applying an older server snapshot.
          if (submissionLock.current || localRecoveryActive.current) return;
          const listed = await api.listConversations();
          if (!cancelled) await refreshConversation(currentId, controller.signal, false, listed.find(row => row.id === currentId)?.updatedAt);
          return;
        }
        if (currentId && await refreshConversation(currentId, controller.signal)) return;
        if (cancelled) return;
        if (implicitRecovery && implicitFresh.current) return;
        if ((startFresh || (studyContext?.activityId || studyContext?.attemptId) || initialSourceIds.length > 0) && !learningAttempt) return;
        // Practice conversations are associated with turns server-side, but the
        // summary/resume contract does not expose that association. Starting a
        // fresh conversation here prevents another practice attempt's tutoring
        // history from being shown as context for this attempt.
        if (!shouldLoadConversationList(learningAttempt)) return;
        const listed = await api.listConversations();
        if (cancelled) return;
        const selected = conversationForAssistant(listed, initialConversationId, learningAttempt?.courseId ?? initialCourseId ?? undefined);
        if (selected && await refreshConversation(selected.id, controller.signal, false, implicitRecovery ? selected.updatedAt : undefined) && !cancelled) {
          setConversationId(selected.id);
        }
      } catch (err) {
        if (!cancelled) {
          setError(userFacingMessage(err, "加载失败"));
          setRecoveryRequired(true);
        }
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [api, initialConversationId, implicitResumeVersion, resumeBoundConversation, initialCourseId, learningAttempt, refreshConversation, refreshOrganization, refreshSources, refreshTutorActions, reload, setConversationId, startFresh, studyContext?.activityId, studyContext?.attemptId, initialSourceIds.length]);

  useEffect(() => {
    const guard = gradedGuard.current;
    const id = guard.receipt?.phase === "submitted" ? guard.receipt.conversationId : null;
    if (!id || !guard.available) {
      if (guard.receipt && !guard.available) {
        setTurns([]); setResume(null); setConversationId(null); setActiveJobId(null); setPending(false);
      }
      return;
    }
    // The local submission refreshes after acknowledgement. Reading an empty
    // conversation during dispatch would clear its pending state and hide Stop.
    if (savedSubmission.current?.dispatched) return;
    let active = true;
    const controller = new AbortController();
    void refreshConversation(id, controller.signal).then(ok => {
      if (active && ok) setConversationId(id);
    }).catch(() => {
      if (active) { setTurns([]); setResume(null); setConversationId(null); setActiveJobId(null); setPending(false); }
    });
    return () => { active = false; controller.abort(); };
  }, [gradedExplanation.receipt?.phase, gradedExplanation.receipt?.conversationId, gradedExplanation.available, reload, refreshConversation, setConversationId]);

  useEffect(() => {
    if (!activeJobId || !conversationId) return;

    const poller = createJobPoller({
      getJob: (signal) => api.getJob(activeJobId, signal),
      onStatus: async (job, signal) => {
        const terminal = TERMINAL_JOB_STATUSES.has(job.status);
        if (!terminal) {
          setPendingHint(jobStatusHint(job));
          return;
        }
        // Keep polling until the completed conversation can actually be restored.
        // The latest conversation job may already be newer than this poll result.
        await refreshConversation(conversationId, signal, true);
      },
      onError: () => {
        setPendingHint("网络有点慢，正在重新查看回答进度…");
      },
    });
    poller.start();
    return () => poller.cancel();
  }, [activeJobId, api, conversationId, refreshConversation]);

  const savedDisplay = useMemo(
    () => {
      const saved = resolveChatMessages({ resume, turns: recoveredTurns });
      return { ...saved, messages: messagesWithStreamingReply(saved.messages, streamingReply) };
    },
    [resume, recoveredTurns, streamingReply],
  );
  const display = useMemo(() => privacy === "ephemeral"
    ? { messages: messagesForChatBranch(savedDisplay.messages, [...ephemeralMessages, ...ephemeralPendingMessages], privacy), historyTruncated: false }
    : savedDisplay, [privacy, savedDisplay, ephemeralMessages, ephemeralPendingMessages]);
  const showingPendingReply = display.messages.some(message => message.role === "assistant" && message.status === "pending");
  const firstTextShown = display.messages.some(message => message.role === "assistant" && message.status === "pending" && Boolean(message.text.trim()));
  const waitPhase = useTurnWaitPhase(pending && !firstTextShown, waitRequestKey ?? activeJobId ?? "local");
  const retryTarget = privacy === "saved" ? failedTurnRetry(recoveredTurns) : null;
  useEffect(() => {
    onRetainStateChange?.({ pending: pending || loading || deferredRefreshPending || uploadPending,
      volatile: privacy === "ephemeral" || sourceSelection !== null || contextEdited
        || Boolean(draft.trim() && (draftUnavailable || !conversationId)) || (!conversationId && selectedSourceIds.length > 0) });
  }, [onRetainStateChange, pending, loading, deferredRefreshPending, uploadPending, privacy, sourceSelection, contextEdited, draft, draftUnavailable, conversationId, selectedSourceIds.length]);
  const composerHistory = useMemo(() => (privacy === "ephemeral" ? ephemeralMessages : savedDisplay.messages)
    .filter(message => message.status !== "pending"), [privacy, ephemeralMessages, savedDisplay.messages]);
  const currentVersions = useMemo(() => Object.fromEntries(sources.map((source) => [source.id, source.version])), [sources]);
  const sourceNames = useMemo(() => Object.fromEntries(sources.map((source) => [source.id, source.name])), [sources]);
  const saveSnippet = useCallback((message: ChatMessageView, selectedText?: SelectedExcerpt) => {
    setSnippetDraft(prepareSnippetDraft(message, selectedText));
  }, []);
  const createCard = useCallback((message: ChatMessageView, selectedText?: SelectedExcerpt) => {
    setCardDraft(prepareSnippetDraft(message, selectedText));
  }, []);

  async function ensureConversation(forCanvas = false): Promise<string> {
    if (conversationId && canReuseAssistantConversation(conversationId, learningAttempt, resume, initialCourseId)) return conversationId;
    onConversationCreateStateChange?.(true);
    try {
    const startKey = !conversationId ? canvasKey(canvasScope) : null;
    const created = await api.createConversation({
      title: forCanvas ? "自由画布" : "学习对话",
      courseId: learningAttempt?.courseId ?? initialCourseId ?? null,
    });
    if (mounted.current && isActiveConversation?.() !== false) bindCanvas(startKey, draftScope, created.id);
    if (!learningAttempt && privacy === "saved") {
      const nextScope = draftScopeFor(created.id);
      draftStore.write(nextScope, draftRef.current);
      // A departed start session must not clear the new session's shared start draft.
      if (mounted.current && isActiveConversation?.() !== false) draftStore.remove(draftScopeRef.current);
      draftScopeRef.current = nextScope;
    }
    if (forCanvas) setCreatedForCanvas(created.id);
    setConversationId(created.id);
    window.dispatchEvent(new Event("opening:conversations-changed"));
    if (mounted.current) onConversationReady?.(created.id);
    return created.id;
    } finally { onConversationCreateStateChange?.(false); }
  }

  const turnStopLock = useRef(false);
  const localStreamInitiated = useRef(false);
  const onLocalStreamChangeRef = useRef(onLocalStreamChange);
  onLocalStreamChangeRef.current = onLocalStreamChange;
  const savedSubmission = useRef<{ conversationId: string | null; clientKey: string; dispatched: boolean; acknowledged: boolean; stopRequested: boolean } | null>(null);
  useEffect(() => {
    if (!pending && !activeJobId && !savedSubmission.current) {
      localStreamInitiated.current = false;
    }
    const streaming = Boolean(
      localStreamInitiated.current &&
        conversationId &&
        privacy === "saved" &&
        (pending || Boolean(activeJobId)),
    );
    onLocalStreamChangeRef.current?.(streaming, conversationId);
  }, [activeJobId, conversationId, pending, privacy]);
  useEffect(() => () => {
    if (localStreamInitiated.current) {
      localStreamInitiated.current = false;
      onLocalStreamChangeRef.current?.(false, conversationIdRef.current);
    }
  }, []);
  const pendingStop = useRef<{ conversationId: string; clientKey: string; jobId?: string } | null>(null);
  const unknownSubmissions = useRef(new Map<string, { conversationId: string; clientKey: string }>());
  const onLocalSubmissionStateChangeRef = useRef(onLocalSubmissionStateChange);
  onLocalSubmissionStateChangeRef.current = onLocalSubmissionStateChange;
  const cancelCurrentTurnRef = useRef<() => void>(() => {});
  const publishLocalSubmissionState = useCallback(() => {
    const saved = savedSubmission.current;
    const stop = pendingStop.current;
    const entries = new Map<string, UnresolvedHostedSubmission>();
    for (const entry of unknownSubmissions.current.values()) {
      entries.set(entry.clientKey, { clientKey: entry.clientKey, reason: "unknown" });
    }
    if (stop) {
      entries.set(stop.clientKey, { clientKey: stop.clientKey, jobId: stop.jobId, reason: "stop" });
    }
    const unresolvedSubmissions = [...entries.values()];
    onLocalSubmissionStateChangeRef.current?.({
      active: saved ? { stopping: saved.stopRequested, stop: () => cancelCurrentTurnRef.current() } : null,
      unresolvedSubmissions,
      clearUnresolvedSubmission: (clientKey: string) => {
        unknownSubmissions.current.delete(clientKey);
        if (pendingStop.current?.clientKey === clientKey) {
          pendingStop.current = null;
          setPendingStopRecovery(false);
          setRecoveryRequired(false);
          setPendingHint("");
        }
        publishLocalSubmissionStateRef.current();
      },
    });
  }, []);
  const publishLocalSubmissionStateRef = useRef(publishLocalSubmissionState);
  publishLocalSubmissionStateRef.current = publishLocalSubmissionState;

  async function stopSavedJob(jobId: string, id: string | null, options?: { fromDeferredStop?: boolean }) {
    if (turnStopLock.current) return;
    turnStopLock.current = true;
    try {
      const job = await api.cancelJob(jobId);
      if (options?.fromDeferredStop && id && pendingStop.current?.conversationId === id) {
        pendingStop.current = null;
        setPendingStopRecovery(false);
        publishLocalSubmissionStateRef.current();
      }
      setActiveJobId(null);
      setPending(false);
      setPendingHint(jobStatusHint(job) || "已停止这次回答。");
      if (id) await refreshConversationRef.current(id);
    } catch (cancelError) {
      if (options?.fromDeferredStop) {
        setActiveJobId(null);
        setPending(false);
        setRecoveryRequired(true);
        if (pendingStop.current) setPendingStopRecovery(true);
      }
      setPendingHint(`还没确认是否已停止：${userFacingMessage(cancelError, "网络暂时不可用")}`);
    } finally { turnStopLock.current = false; }
  }
  const stopSavedJobRef = useRef(stopSavedJob);
  stopSavedJobRef.current = stopSavedJob;

  function reconcileDeferredSavedJob(hint?: string): boolean {
    const savedJobId = deferredActiveJob.current;
    deferredActiveJob.current = null;
    if (!savedJobId) return false;
    setActiveJobId(savedJobId);
    setPending(true);
    if (hint) setPendingHint(hint);
    return true;
  }

  function cancelCurrentTurn(): void {
    if (activeJobId && turnStopLock.current) return;
    cancelJobStream();
    if (activeJobId) {
      void stopSavedJob(activeJobId, conversationId);
      return;
    }
    const saved = savedSubmission.current;
    if (saved) {
      saved.stopRequested = true;
      setStoppingSaved(true);
      publishLocalSubmissionStateRef.current();
      setPendingHint(saved.dispatched ? "提问已发出，正在等待确认后停止回答。" : "已停止，提问尚未发送。");
      return;
    }
    if (privacy !== "ephemeral") return;
    abortRef.current?.abort();
    abortRef.current = null;
    localEphemeralInFlight.current = false;
    setEphemeralPendingMessages([]);
    submissionLock.current = null;
    if (!reconcileDeferredSavedJob("已停止本轮临时对话；已恢复同步正在进行的保存对话。")) {
      setPending(false);
      setPendingHint("已停止。这是临时对话，内容不会保存。");
    }
  }
  cancelCurrentTurnRef.current = cancelCurrentTurn;

  /** Same question, retry key derived from the failed turn: the server replays rather than charging twice. */
  async function retryFailedTurn(target: FailedTurnRetry | null = retryTarget): Promise<void> {
    if (!target || !conversationId || submissionLock.current || pending || loading || deferredRefreshPendingRef.current || recoveryRequired || interactionDisabled
      || unknownTurnRecovery(unknownJob, Date.now())?.canRetry === false) return;
    const token = Symbol("failed-turn-retry");
    submissionLock.current = token;
    setError(""); setPendingHint(""); setPending(true);
    const startedAt = submitClocks.current.get(target.clientKey) ?? performance.now();
    submitClocks.current.set(target.clientKey, startedAt);
    setWaitRequestKey(target.clientKey);
    let submitted = false;
    pendingStop.current = null;
    setPendingStopRecovery(false);
    const saved = { conversationId, clientKey: target.clientKey, dispatched: true, acknowledged: false, stopRequested: false };
    localStreamInitiated.current = true;
    savedSubmission.current = saved;
    publishLocalSubmissionStateRef.current();
    try {
      const result = await submitFailedTurnRetry(conversationId, target, input => api.submitTurn(input));
      saved.acknowledged = true;
      submitted = true;
      unknownSubmissions.current.delete(saved.clientKey);
      setUnknownJob(null);
      if (saved.stopRequested) {
        pendingStop.current = { conversationId: saved.conversationId, clientKey: saved.clientKey, jobId: result.jobId };
        publishLocalSubmissionStateRef.current();
        setActiveJobId(null);
        setPending(false);
        await stopSavedJobRef.current(result.jobId, conversationId, { fromDeferredStop: true });
      } else {
        setActiveJobId(result.jobId);
        setFirstTextTiming({ jobId: result.jobId, clientKey: target.clientKey, startedAt });
        setPendingHint("已按原提问重试，正在准备回答…");
        await refreshConversationRef.current(conversationId);
      }
    } catch (error) {
      if (!submitted) setPending(false);
      if (saved.stopRequested && !submitted) {
        if (!isDefiniteUnpersistedTurnError(error)) {
          pendingStop.current = { conversationId: saved.conversationId, clientKey: saved.clientKey };
          publishLocalSubmissionStateRef.current();
          setPendingStopRecovery(true);
          setPendingHint("尚未确认发送结果，请重新读取对话。");
          setRecoveryRequired(true);
        } else {
          setPendingHint("已停止，提问未发送。");
        }
      } else if (!submitted && !isDefiniteUnpersistedTurnError(error)) {
        unknownSubmissions.current.set(saved.clientKey, { conversationId: saved.conversationId, clientKey: saved.clientKey });
        publishLocalSubmissionStateRef.current();
      }
      setError(formatTurnError(error));
    } finally {
      if (savedSubmission.current === saved) {
        savedSubmission.current = null;
        setStoppingSaved(false);
        publishLocalSubmissionStateRef.current();
        reconcileDeferredResumeRef.current(saved.conversationId ?? conversationIdRef.current ?? initialConversationId);
      }
      if (submissionLock.current === token) submissionLock.current = null;
    }
  }
  const retryFailedTurnRef = useRef(retryFailedTurn);
  retryFailedTurnRef.current = retryFailedTurn;

  /** Stalled before any text: stop the job first; only a confirmed stop (cancelled/failed) is resent. */
  async function retryStalledTurn(): Promise<void> {
    const jobId = activeJobId;
    const id = conversationId;
    if (!jobId || !id || turnStopLock.current) return;
    turnStopLock.current = true;
    const last = recoveredTurns.at(-1);
    cancelJobStream();
    try {
      const job = await api.cancelJob(jobId);
      setActiveJobId(null);
      setPending(false);
      if ((job.status === "cancelled" || job.status === "failed") && last?.role === "assistant") {
        setPendingHint("");
        setQueuedRetry(last.id);
      } else setPendingHint(jobStatusHint(job));
      await refreshConversation(id);
    } catch (cancelError) {
      setPendingHint(`还没确认是否已停止：${userFacingMessage(cancelError, "网络暂时不可用")}`);
    } finally { turnStopLock.current = false; }
  }
  useEffect(() => {
    if (!queuedRetry || pending || loading || deferredRefreshPending || recoveryRequired) return;
    const last = recoveredTurns.at(-1);
    if (last?.id === queuedRetry && last.status === "pending") return; // refreshed turns not read yet
    setQueuedRetry(null);
    const target = failedTurnRetry(recoveredTurns);
    if (target?.assistantTurnId === queuedRetry) retryFailedTurnRef.current(target);
  }, [queuedRetry, pending, loading, deferredRefreshPending, recoveryRequired, recoveredTurns]);

  async function handleSubmit(input: ComposerSubmit, options?: { preserveDraft: boolean; gradedAttempt?: boolean; skipAnalyzeShortcut?: boolean }): Promise<ComposerSubmitResult> {
    // Composer and reply actions share the same preflight/send boundary.
    if (submissionLock.current || pending || loading || deferredRefreshPendingRef.current || recoveryRequired || interactionDisabled) return { accepted: false };
    const token = Symbol("submission");
    submissionLock.current = token;
    try {
      return await submitRequest(input, options);
    } finally {
      // A cancelled temporary request may finish after a newer request started.
      if (submissionLock.current === token) submissionLock.current = null;
    }
  }

  async function submitRequest(input: ComposerSubmit, options?: { preserveDraft: boolean; gradedAttempt?: boolean; skipAnalyzeShortcut?: boolean }): Promise<ComposerSubmitResult> {
    // Check the current clock at the actual send boundary, including background tabs.
    if (unknownTurnRecovery(unknownJob, Date.now())?.canRetry === false) return { accepted: false };
    if (lectureState) {
      setPausedLecture({ messageId: lectureState.messageId, step: lectureState.step });
      setLectureState(null);
    }
    setError("");
    setPendingHint("");
    setAutoSelectNotice(null);
    const { querySystem } = inferComposerIntent({ ...input, history: composerHistory,
      practiceMode: Boolean(learningAttempt || studyContext?.attemptId), defaultMode: studyContext?.activityId ? "hint" : undefined });
    if (!querySystem && studyContextError) { setError(studyContextError); return { accepted: false }; }
    const releaseSourceVerification = () => {
      if (!verifyingSourceRef.current) return;
      verifyingSourceRef.current = false;
      setVerifyingSource(false);
    };
    if (!querySystem && studyContext?.sourceId && studyContext.sourceVersion !== undefined) {
      verifyingSourceRef.current = true;
      setVerifyingSource(true);
      try {
        const sequence = ++sourceRequestSequence.current;
        const latestSources = await api.listSources();
        if (!mounted.current) { verifyingSourceRef.current = false; return { accepted: false }; }
        if (sequence === sourceRequestSequence.current) setSources(latestSources);
        const problem = pinnedStudySourceProblem(studyContext, latestSources);
        if (problem) { releaseSourceVerification(); setError(problem); return { accepted: false }; }
      } catch {
        if (mounted.current) { releaseSourceVerification(); setError("指定资料暂时无法读取，问题已保留，请重试。"); }
        else verifyingSourceRef.current = false;
        return { accepted: false };
      }
    }
    const submittedText = options?.gradedAttempt ? input.text : querySystem ? input.text : questionWithStudyContext(input.text, studyContext);
    if (submittedText.length > 20000) { releaseSourceVerification(); setError("问题和携入背景合计超过 20000 字，请缩短问题或选中片段后再发送。"); return { accepted: false }; }
    let page: number | null | undefined;
    try {
      page = querySystem ? undefined : pageForSubmit(currentPage);
    } catch (err) {
      releaseSourceVerification();
      setError(userFacingMessage(err, "页码无效"));
      return { accepted: false };
    }

    if (!options?.gradedAttempt && !querySystem && materialMode === "selected" && !requestSourceIds.length) {
      releaseSourceVerification();
      setError("请先选择资料，或切换为自动参考 / 不用资料。"); setContextOpen(true); return { accepted: false };
    }

    const questionText = input.text.trim();
    if (
      !options?.skipAnalyzeShortcut &&
      agent &&
      privacy === "saved" &&
      onAgentAnalyzeSources &&
      !input.strategyTemplateId &&
      !options?.gradedAttempt &&
      !querySystem &&
      requestSourceIds.length > 0 &&
      /一键分析|深度分析|(?:提炼|拆解|梳理|总结).*(?:考点|讲义|课件|全文)|(?:生成|出).*(?:盲测|快测|闪卡|冲刺计划|公式表)/u.test(questionText)
    ) {
      releaseSourceVerification();
      setDraft(studyDraft(sheet.material, ""));
      onAgentAnalyzeSources({
        sourceIds: requestSourceIds,
        courseId: boundCourseId ?? undefined,
        prompt: questionText,
      });
      return { accepted: true };
    }

    const priorSubmittedAt = submitClocks.current.get(input.clientKey);
    const submittedAt = priorSubmittedAt ?? performance.now();
    submitClocks.current.set(input.clientKey, submittedAt);
    if (submitClocks.current.size > 32) submitClocks.current.delete(submitClocks.current.keys().next().value!);
    setFirstTextTiming(null);
    setWaitRequestKey(input.clientKey);
    setPending(true);
    releaseSourceVerification();
    let jobSubmitted = false;
    const abortController = new AbortController();
    abortRef.current = abortController;
    const saved = input.privacy === "ephemeral" && !learningAttempt
      ? null
      : { conversationId: null as string | null, clientKey: input.clientKey, dispatched: false, acknowledged: false, stopRequested: false };
    if (saved) {
      localStreamInitiated.current = true;
      pendingStop.current = null;
      setPendingStopRecovery(false);
    }
    savedSubmission.current = saved;
    if (saved) publishLocalSubmissionStateRef.current();
    try {
      if (!saved) {
        localEphemeralInFlight.current = true;
        const history = ephemeralHistoryFromMessages(ephemeralMessages);
        let receivedDelta = false;
        setEphemeralPendingMessages([
          { id: `ephemeral-user-${input.clientKey}`, role: "user", text: submittedText, citations: [], citationLabels: [], origin: "ephemeral" },
          { id: `ephemeral-assistant-${input.clientKey}`, role: "assistant", text: "", citations: [], citationLabels: [], origin: "ephemeral", status: "pending", streamed: true },
        ]);
        const output = await api.replyEphemeral({
          clientKey: input.clientKey,
          ...(input.purpose ? { purpose: input.purpose } : {}),
          ...(input.querySystem ? { querySystem: true } : {}),
          ...(!querySystem ? { contextAnchor: studyContextAnchor(studyContext ? { ...studyContext, purpose: supportPurpose } : undefined, learningAttempt) } : {}),
          text: submittedText,
          sourceIds: requestSourceIds,
          ...(!querySystem ? { sourceSelection: materialMode } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          history,
          ...(ephemeralPrivacyEpoch === undefined ? {} : { historyPrivacyEpoch: ephemeralPrivacyEpoch }),
          ...(!querySystem && materialMode !== "none" && page !== undefined ? { currentPage: page } : {}),
          ...(!querySystem && studyContext?.chunkId ? { chunkId: studyContext.chunkId } : {}),
          // Package B/C: course scope lets server fill/narrow when sourceIds empty.
          ...(boundCourseId ? { courseId: boundCourseId } : {}),
        }, abortController.signal, delta => {
          if (abortController.signal.aborted || abortRef.current !== abortController) return;
          receivedDelta = true;
          setEphemeralPendingMessages(current => current.map(message => message.role === "assistant"
            ? { ...message, text: message.text + delta } : message));
        });
        if (abortController.signal.aborted || abortRef.current !== abortController) return { accepted: false };
        if (output.exposureReceipt) void acknowledgeStudyExposure(output.exposureReceipt).catch(() => undefined);
        setEphemeralPrivacyEpoch(output.privacyEpoch);
        const applied = applyEffectiveSourceIds(output.effectiveSourceIds);
        const turnSourceIds = applied.sourceIds ?? requestSourceIds;
        if (applied.sourceIds && materialMode === "selected") {
          setSelectedSourceIds(applied.sourceIds);
        }
        if (applied.notice) {
          setAutoSelectNotice(applied.notice);
        }
        setEphemeralMessages((current) => appendEphemeralResponseIfActive(current, {
          clientKey: input.clientKey,
          text: submittedText,
          mode: input.mode,
          sourceIds: turnSourceIds,
          streamed: receivedDelta,
          output,
        }, abortController.signal));
        setEphemeralPendingMessages([]);
        setPendingHint(output.historyDiscarded
          ? "隐私设置已变化或旧临时历史无法验证，已清除旧临时上下文；本次只发送当前输入和允许的材料。"
          : "本轮仅保留在当前标签页；刷新后不会恢复。");
        preserveEntrySelection.current = false;
        if (!options?.preserveDraft) setDraft("");
        localEphemeralInFlight.current = false;
        abortRef.current = null;
        if (!reconcileDeferredSavedJob()) setPending(false);
        return { accepted: true };
      }
      const id = options?.gradedAttempt
        ? await gradedExplanation.prepareConversation(input.clientKey, ensureConversation, () => saved.stopRequested)
        : await ensureConversation();
      if (!id || saved.stopRequested) return { accepted: false };
      if (options?.gradedAttempt) {
        gradedExplanation.markStarted(id, input.clientKey);
        setConversationId(id);
      }
      saved.conversationId = id;
      saved.dispatched = true;
      const submitted = await api.submitTurn({
        ...(input.strategyTemplateId ? { strategyTemplateId: input.strategyTemplateId } : {}),
        ...(input.purpose ? { purpose: input.purpose } : {}),
        ...(input.querySystem ? { querySystem: true } : {}),
        ...(!querySystem ? { contextAnchor: options?.gradedAttempt
          ? studyContextAnchor({ ...Object.fromEntries(Object.entries(learningAttempt?.contextAnchor ?? {}).filter(([, value]) => value != null)), courseId: learningAttempt?.courseId, purpose: "learning_help" }, learningAttempt)
          : studyContextAnchor(studyContext ? { ...studyContext, purpose: supportPurpose } : undefined, learningAttempt) } : {}),
        conversationId: id,
        text: submittedText,
        sourceIds: options?.gradedAttempt ? [] : requestSourceIds,
        ...(!querySystem ? { sourceSelection: options?.gradedAttempt ? "auto" as const : materialMode } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
        clientKey: input.clientKey,
        privacy: "saved",
        ...learningAttemptTurnContext(learningAttempt),
        ...(!options?.gradedAttempt && !querySystem && materialMode !== "none" && page !== undefined ? { currentPage: page } : {}),
        ...(!options?.gradedAttempt && !querySystem && studyContext?.chunkId ? { chunkId: studyContext.chunkId } : {}),
      });
      setUnknownJob(null);
      saved.acknowledged = true;
      jobSubmitted = true;
      unknownSubmissions.current.delete(saved.clientKey);
      abortRef.current = null;
      preserveEntrySelection.current = false;
      if (!options?.preserveDraft) setDraft("");
      if (saved.stopRequested) {
        pendingStop.current = { conversationId: id, clientKey: saved.clientKey, jobId: submitted.jobId };
        publishLocalSubmissionStateRef.current();
        setActiveJobId(null);
        setPending(false);
        await stopSavedJobRef.current(submitted.jobId, id, { fromDeferredStop: true });
      } else {
        if (submitted.replayed === false || priorSubmittedAt !== undefined) {
          setFirstTextTiming({ jobId: submitted.jobId, clientKey: input.clientKey, startedAt: submittedAt });
        }
        setActiveJobId(submitted.jobId);
        setPendingHint(input.strategyTemplateId ? "两个模型正在轮流讨论，完成后会一起展示各轮发言。" : "已发送，正在准备回答…");
        await refreshConversationRef.current(id);
      }
      return { accepted: true };
    } catch (err) {
      if (saved?.stopRequested && !jobSubmitted) {
        if (saved.dispatched && !isDefiniteUnpersistedTurnError(err)) {
          if (saved.conversationId) {
            pendingStop.current = { conversationId: saved.conversationId, clientKey: saved.clientKey };
            publishLocalSubmissionStateRef.current();
            setPendingStopRecovery(true);
          }
          setPendingHint("尚未确认发送结果，请重新读取对话。");
          setRecoveryRequired(true);
        } else {
          setPendingHint("已停止，提问未发送。");
        }
        setPending(false);
        return { accepted: false };
      }
      // A cancelled temporary request must not clear a newer request's partial reply.
      const ownsAbort = abortRef.current === abortController;
      if (abortController.signal.aborted && !ownsAbort) return { accepted: false };
      if (ownsAbort) abortRef.current = null;
      if (!saved && ownsAbort) localEphemeralInFlight.current = false;
      setEphemeralPendingMessages([]);
      if (abortController.signal.aborted) {
        if (!reconcileDeferredSavedJob()) setPending(false);
        setError("");
        return { accepted: false };
      }
      if (saved && !jobSubmitted && saved.dispatched && saved.conversationId && !isDefiniteUnpersistedTurnError(err)) {
        unknownSubmissions.current.set(saved.clientKey, { conversationId: saved.conversationId, clientKey: saved.clientKey });
        publishLocalSubmissionStateRef.current();
      }
      if (!jobSubmitted && !reconcileDeferredSavedJob()) setPending(false);
      if (err instanceof OpeningApiError && err.code === "PRIVACY_CHANGED") {
        setEphemeralMessages([]);
        setEphemeralPrivacyEpoch(undefined);
        setPendingHint("隐私设置已变化，旧临时上下文已清除；本次未发送，请确认材料后重试。");
      }
      if (
        err instanceof OpeningApiError &&
        err.code === "page_not_in_sources" &&
        currentPage.trim() !== ""
      ) {
        setCurrentPage("");
      }
      setError(input.privacy === "ephemeral" ? `${formatTurnError(err)} 本轮回答未完成，问题已保留。` : formatTurnError(err));
      if (input.privacy === "ephemeral" && !learningAttempt && isEphemeralNotSentError(err)) {
        return { accepted: false, retryNotSent: true };
      }
      return { accepted: false };
    } finally {
      if (saved && savedSubmission.current === saved) {
        savedSubmission.current = null;
        setStoppingSaved(false);
        if (abortRef.current === abortController) abortRef.current = null;
        if (!saved.dispatched) {
          setPending(false);
          if (saved.stopRequested) setPendingHint("已停止，提问尚未发送。");
        }
        publishLocalSubmissionStateRef.current();
        reconcileDeferredResumeRef.current(saved.conversationId ?? conversationIdRef.current ?? initialConversationId);
      }
    }
  }

  function switchTeachingMode(mode: TutorMode, fromSpeech = false) {
    modePrefillNonceRef.current = Math.max(Date.now(), modePrefillNonceRef.current + 1);
    setModePrefill({ mode, nonce: modePrefillNonceRef.current, fromSpeech });
    document.getElementById(draftId)?.focus();
  }

  function handleTutorAction(action: ThinTutorAction): void {
    applyTutorActionIntent(tutorActionIntent(action));
  }

  function applyTutorActionIntent(intent: TutorActionIntent): void {
    if (pending || loading || recoveryRequired || interactionDisabled) return;
    switch (intent.kind) {
      case "clarify":
        setContextOpen(true);
        return;
      case "guided":
      case "worked_example": {
        // A teaching suggestion may replace its own placeholder, never a learner's work.
        const current = draftRef.current;
        if (!current.trim() || current === untouchedSuggestion.current) {
          const suggestion = presetPromptForMode(intent.mode);
          setDraft(suggestion);
          untouchedSuggestion.current = suggestion;
        }
        switchTeachingMode(intent.mode);
        return;
      }
      case "independent_variant":
        setPendingHint("待验证：请从绑定的学习活动继续；聊天中生成的题不会自动计入独立作答。");
        return;
    }
  }

  const sheet = agent ? readStudyDraft(draft) : { material: "", question: draft };
  function appendToQuestion(text: string) {
    const current = agent ? readStudyDraft(draftRef.current) : { material: "", question: draftRef.current };
    const question = [current.question, text].filter(Boolean).join("\n");
    setDraft(agent ? studyDraft(current.material, question) : question);
    document.getElementById(draftId)?.focus();
  }
  const setPrompt = useCallback((value: string) => {
    if (pending || loading || recoveryRequired || interactionDisabled) return;
    const current = agent ? readStudyDraft(draftRef.current) : { material: "", question: draftRef.current };
    setDraft(studyDraft(current.material, replacePromptDraft(current.question, value, () => window.confirm("将内容带入输入？已有未发送的内容将被替换。"))));
    window.requestAnimationFrame(() => document.getElementById(draftId)?.focus());
  }, [pending, loading, recoveryRequired, interactionDisabled, setDraft, draftId, agent]);
  function prepareStarter(starter: AssistantStarter) {
    if (pending || loading || recoveryRequired || interactionDisabled) return;
    const next = replacePromptDraft(draftRef.current, starter.text, () => window.confirm("替换当前未发送的提问？"));
    if (next !== starter.text) return;
    const nonce = Date.now();
    setDraft(next);
    setModePrefill({ mode: starter.mode, nonce });
    setPurposePrefill({ purpose: starter.purpose, nonce });
    window.requestAnimationFrame(() => document.getElementById(draftId)?.focus());
  }
  const gradedExplainKey = useRef<string | null>(null);
  const gradedExplainBusy = useRef(false);
  const [gradedExplainSubmitted, setGradedExplainSubmitted] = useState(false);
  const gradedReceiptBlocksSend = Boolean(gradedExplanation.receipt && gradedExplanation.receipt.phase !== "ready");
  const versionScopeKey = `${privacy}:${conversationId ?? "new"}`;
  const activeVersionState = versionStateByKey[versionScopeKey] ?? EMPTY_VERSION_STATE;
  useEffect(() => {
    setVersionStateByKey(current => {
      const prev = current[versionScopeKey];
      if (!prev?.pending) return current;
      const next = reconcileVersionState(prev, display.messages);
      return next === prev ? current : { ...current, [versionScopeKey]: next };
    });
  }, [display.messages, versionScopeKey]);
  const versionedDisplay = useMemo(
    () => resolveVersionedMessages(display.messages, activeVersionState, showAllVersions),
    [display.messages, activeVersionState, showAllVersions],
  );
  const handleSelectVersion = useCallback((groupId: string, nextIndex: number) => {
    setVersionStateByKey(current => {
      const prev = current[versionScopeKey] ?? EMPTY_VERSION_STATE;
      const next = selectMessageVersion(prev, groupId, nextIndex);
      return next === prev ? current : { ...current, [versionScopeKey]: next };
    });
  }, [versionScopeKey]);
  function modeForResend(rawMode: TutorMode | undefined): TutorMode | undefined {
    const practice = Boolean(learningAttempt || studyContext?.attemptId);
    if (!rawMode) return practice ? "hint" : undefined;
    if (practice && rawMode !== "hint" && rawMode !== "explain") return "hint";
    return rawMode;
  }
  async function handleRegenerateMessage(assistantMessage: ChatMessageView): Promise<void> {
    if (pending || loading || deferredRefreshPendingRef.current || recoveryRequired || interactionDisabled || waitingForUnknown || unknownJob || gradedReceiptBlocksSend) return;
    if (assistantMessage.role !== "assistant" || assistantMessage.systemQuery) return;
    const index = display.messages.findIndex(item => item.id === assistantMessage.id);
    let pairedUser: ChatMessageView | undefined;
    for (let i = index - 1; i >= 0; i -= 1) {
      const candidate = display.messages[i]!;
      if (candidate.role === "user") { pairedUser = candidate; break; }
    }
    if (!pairedUser || !pairedUser.text.trim()) return;
    const knownIds = display.messages.map(item => item.id);
    setVersionStateByKey(current => ({
      ...current,
      [versionScopeKey]: {
        ...(current[versionScopeKey] ?? EMPTY_VERSION_STATE),
        pending: { kind: "regenerate", sourceUserId: pairedUser.id, sourceAssistantId: assistantMessage.id, knownIds },
      },
    }));
    const result = await handleSubmit({
      text: pairedUser.text,
      mode: modeForResend(pairedUser.mode ?? assistantMessage.mode),
      purpose: "answer",
      privacy,
      clientKey: `regen-${safeRandomUUID()}`,
    }, { preserveDraft: true, skipAnalyzeShortcut: true });
    if (!result.accepted) {
      setVersionStateByKey(current => {
        const prev = current[versionScopeKey];
        return prev?.pending ? { ...current, [versionScopeKey]: { ...prev, pending: null } } : current;
      });
    }
  }
  async function handleEditUserMessage(userMessage: ChatMessageView, nextText: string): Promise<{ accepted: boolean; error?: string }> {
    if (pending || loading || deferredRefreshPendingRef.current || recoveryRequired || interactionDisabled || waitingForUnknown || unknownJob || gradedReceiptBlocksSend) {
      return { accepted: false, error: "当前暂不可重发，已保留你的修改。" };
    }
    if (userMessage.role !== "user" || userMessage.systemQuery || !nextText.trim()) {
      return { accepted: false, error: "请输入非空问题内容。" };
    }
    const index = display.messages.findIndex(item => item.id === userMessage.id);
    const pairedAssistant = display.messages[index + 1]?.role === "assistant" && !display.messages[index + 1]?.systemQuery
      ? display.messages[index + 1]
      : undefined;
    const knownIds = display.messages.map(item => item.id);
    setVersionStateByKey(current => ({
      ...current,
      [versionScopeKey]: {
        ...(current[versionScopeKey] ?? EMPTY_VERSION_STATE),
        pending: { kind: "edit", sourceUserId: userMessage.id, sourceAssistantId: pairedAssistant?.id, knownIds },
      },
    }));
    const result = await handleSubmit({
      text: nextText,
      mode: modeForResend(userMessage.mode),
      purpose: "answer",
      privacy,
      clientKey: `edit-${safeRandomUUID()}`,
    }, { preserveDraft: true, skipAnalyzeShortcut: true });
    if (!result.accepted) {
      setVersionStateByKey(current => {
        const prev = current[versionScopeKey];
        return prev?.pending ? { ...current, [versionScopeKey]: { ...prev, pending: null } } : current;
      });
      return { accepted: false, error: "未能重发，已保留你的修改。" };
    }
    return { accepted: true };
  }
  async function explainGradedAttempt() {
    if (!gradedExplanation.available || pending || loading || recoveryRequired || interactionDisabled
      || waitingForUnknown || unknownJob || gradedReceiptBlocksSend || gradedExplainBusy.current || gradedExplainSubmitted || submissionLock.current) return;
    gradedExplainBusy.current = true;
    // Keep the original key after every uncertain response; terminal retries use the existing reply controls.
    gradedExplainKey.current = gradedExplanation.receipt?.clientKey ?? gradedExplainKey.current ?? nextClientKey({ clientKey: null, fingerprint: null, nextFingerprint: "graded-attempt-explain" }).clientKey;
    try {
      await gradedExplanation.withOperationLock(async () => {
        const result = await handleSubmit({ text: GRADED_ATTEMPT_EXPLANATION_TEXT, mode: "explain", purpose: "answer",
          privacy: "saved", clientKey: gradedExplainKey.current! }, { preserveDraft: true, gradedAttempt: true });
        if (result.accepted) setGradedExplainSubmitted(true);
      });
    } catch (error) {
      setError(userFacingMessage(error, "之前的讲解暂时无法恢复，未重复创建。"));
    } finally { gradedExplainBusy.current = false; }
  }
  const directReplyKey = useRef<{ clientKey: string; fingerprint: string } | null>(null);
  const directReplyBusy = useRef(false);
  async function prepareReplyMode(action: "hint" | "explain" | "practice" | "rephrase") {
    if (pending || loading || recoveryRequired || interactionDisabled || directReplyBusy.current) return;
    if (action === "hint") {
      switchTeachingMode("hint");
      return;
    }
    const reply = display.messages.at(-1);
    if (!reply || reply.role !== "assistant" || reply.systemQuery || (reply.status && reply.status !== "complete")) return;
    const mode = action === "explain" ? "explain" : "hint";
    const text = replyPrompts[action];
    const issued = nextClientKey({ clientKey: directReplyKey.current?.clientKey ?? null, fingerprint: directReplyKey.current?.fingerprint ?? null,
      nextFingerprint: `${reply.id}:${conversationId ?? ""}:${studyConversationIdentity(studyContext)}:${supportPurpose}:${logicalSendFingerprint({ text, mode, privacy, sourceSelection: materialMode, sourceIds: requestSourceIds, currentPage: pageIntentValue(currentPage) })}` });
    directReplyKey.current = issued;
    directReplyBusy.current = true;
    try {
      const result = await handleSubmit({ text, mode, purpose: "answer", privacy, clientKey: issued.clientKey }, { preserveDraft: true });
      if (result.accepted || privacy === "ephemeral" && result.retryNotSent) directReplyKey.current = null;
    } finally { directReplyBusy.current = false; }
  }
  function prepareUnknownQuestion() {
    if (!retryQuestion || pending || loading || recoveryRequired || unknownTurnRecovery(unknownJob, Date.now())?.canRetry !== true) return;
    const next = replacePromptDraft(draft, retryQuestion.text, () => window.confirm("将原问题带回输入框？当前未发送的内容将被替换。"));
    if (next !== retryQuestion.text) return;
    changePrivacy("saved");
    branchDrafts.current.saved = next;
    setDraft(next);
    draftStore.write(draftScope, next);
    setPurposePrefill(null);
    setModePrefill({ mode: retryQuestion.mode, nonce: Date.now() });
    // This is an explicit new question, not a replay of an unconfirmed submission key.
    setRetryDraftVersion(value => value + 1);
    setPendingHint("");
    window.requestAnimationFrame(() => document.getElementById(draftId)?.focus());
  }
  const inset = embedded || companion;
  const Heading = inset ? "h2" : "h1";
  const sourceProblem = !loading ? pinnedStudySourceProblem(studyContext, sources) : null;
  const contextProblem = studyContextError ?? sourceProblem;
  const returnHref = studyContextReturnHref(studyContext);
  const ordinaryQuestion = !embedded && !learningAttempt && !studyContext?.attemptId;
  const practiceSource = materialMode === "selected" && selectedSourceIds.length === 1 ? sources.find(source => source.id === selectedSourceIds[0]) : undefined;
  const practiceAnchor = ordinaryQuestion && boundCourseId && practiceSource && conversationId && turns.some(turn => turn.role === "assistant" && turn.status === "complete")
    ? { courseId: boundCourseId, sourceId: practiceSource.id, sourceVersion: studyContext?.sourceId === practiceSource.id ? studyContext.sourceVersion ?? practiceSource.version : practiceSource.version,
      ...(currentPage && Number.isInteger(Number(currentPage)) && Number(currentPage) > 0 ? { page: Number(currentPage) } : {}),
      ...(studyContext?.sourceId === practiceSource.id && studyContext.chunkId ? { chunkId: studyContext.chunkId } : {}) } : null;
  const lastReply = display.messages.at(-1);
  const topic = lastReply?.role === "assistant" && !lastReply.systemQuery && lastReply.status === "complete"
    ? practiceTopic(display.messages) : undefined;
  const practiceLink = topic && practiceAnchor && practiceSource?.version === practiceAnchor.sourceVersion && privacy === "saved"
    ? objectHref(`/opening/courses/${practiceAnchor.courseId}/study?mode=matrix&exercise=${topic}&variant=0&sourceId=${practiceAnchor.sourceId}&sourceVersion=${practiceAnchor.sourceVersion}`) : null;
  const proposalsEnabled = privacy === "saved" && !loading && !embedded && Boolean(conversationId);
  const proposalState = usePendingProposals(api, {
    enabled: proposalsEnabled,
    ...(conversationId ? { conversationId } : {}),
  }, [...turns].reverse().find(turn => turn.role === "assistant" && turn.status === "complete")?.id ?? "");
  const showProposalRail = agent && proposalsEnabled && proposalState.total > 0;
  const [proposalRailOpen, setProposalRailOpen] = useState(false);
  const [studyNoteOpen, setStudyNoteOpen] = useState(false);
  const [drillStack, setDrillStack] = useState<DrillNode[]>([]);
  const [lectureState, setLectureState] = useState<{ messageId: string; step: number; playing: boolean } | null>(null);
  const [pausedLecture, setPausedLecture] = useState<{ messageId: string; step: number } | null>(null);
  const [mindMapOpen, setMindMapOpen] = useState(false);
  const [scrollToMessageId, setScrollToMessageId] = useState<string | null>(null);
  useEffect(() => {
    setDrillStack([]);
    setLectureState(null);
    setPausedLecture(null);
    setMindMapOpen(false);
    setScrollToMessageId(null);
  }, [conversationId, privacy]);
  const [narrowExploreViewport, setNarrowExploreViewport] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const xlMedia = window.matchMedia("(min-width: 1280px)");
    const sync = () => setNarrowExploreViewport(!xlMedia.matches);
    sync();
    xlMedia.addEventListener?.("change", sync);
    return () => xlMedia.removeEventListener?.("change", sync);
  }, []);
  const mindMapGraph = useMemo(
    () => (agent && mindMapOpen ? buildMindMapGraph(display.messages) : { nodes: [], edges: [] }),
    [agent, mindMapOpen, display.messages],
  );
  const openDrillForTerm = useCallback(
    (term: ExplorableTerm, related: readonly ExplorableTerm[]) => {
      if (lectureState) {
        setPausedLecture({ messageId: lectureState.messageId, step: lectureState.step });
        setLectureState(null);
      }
      setDrillStack(previous => pushDrillNode(previous, term, related));
    },
    [lectureState],
  );
  const handleLectureInterrupt = useCallback(
    (messageId: string, step: LectureStep) => {
      setPausedLecture({ messageId, step: step.index });
      setLectureState(null);
      setPrompt(`关于刚才第 ${step.index + 1} 步「${step.heading}」，我想插话问一下：`);
    },
    [setPrompt],
  );
  const showDrillRail = agent && drillStack.length > 0;
  const renderProposalRail = showProposalRail && (narrowExploreViewport || !showDrillRail);
  const currentDrillTerm = drillStack.at(-1)?.term ?? null;
  const currentDrillSource = currentDrillTerm
    ? display.messages.find(item => item.id === currentDrillTerm.sourceMessageId) ?? null
    : null;
  const canSaveCurrentDrillTerm = Boolean(currentDrillSource && snippetSaveAvailability(currentDrillSource) === "available");
  const contextUpload = useUploadStripController({
    api,
    onUploaded: handleUploaded,
    onRetainStateChange: setContextUploadPending,
    disabled: pending || loading || recoveryRequired || interactionDisabled,
    courseId: boundCourseId,
  });
  const composerBusy = pending || loading || deferredRefreshPending || recoveryRequired || interactionDisabled || uploadPending || contextUpload.recording;
  const rootRef = useRef<HTMLElement>(null);
  const [ancestorHidden, setAncestorHidden] = useState(false);
  useEffect(() => {
    if (parked) {
      setAncestorHidden(false);
      return;
    }
    const element = rootRef.current;
    if (!element) return;
    const check = () => setAncestorHidden(element.closest("[hidden],[inert]") !== null);
    check();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(check);
    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
      observer.observe(node, { attributes: true, attributeFilter: ["hidden", "inert", "class"] });
    }
    return () => observer.disconnect();
  }, [parked, companion]);
  const effectiveParked = parked || ancestorHidden;
  useEffect(() => {
    if (effectiveParked) {
      setContextOpen(false);
      setStageOpen(false);
      setTeachingOpen(false);
    }
  }, [effectiveParked]);
  const startNewBlocked = Boolean(interactionDisabled || contextUpload.recording || (!isActiveConversation && (pending || verifyingSource || uploadPending || loading || deferredRefreshPending || recoveryRequired)));
  const isStartNewBlocked = () => Boolean(interactionDisabled || contextUpload.isRecording() || (!isActiveConversation && (pending || verifyingSource || verifyingSourceRef.current || uploadPending || loading || deferredRefreshPendingRef.current || recoveryRequired)));
  const hasUnsentDraft = () => Boolean(draft.trim() || branchDrafts.current.saved.trim() || branchDrafts.current.ephemeral.trim());
  const canStartNew = () => {
    const hosted = Boolean(isActiveConversation);
    if (isStartNewBlocked()) return false;
    if ((!hosted || (agent && !conversationId)) && hasUnsentDraft() && !window.confirm("开始新对话？当前未发送的输入将被清空。")) return false;
    return true;
  };
  const clearUnsavedDraftForStartNew = () => {
    if (conversationId) return;
    draftStore.remove(draftScopeRef.current);
    if (!pending && !loading && !uploadPending && !queuedRetry) {
      draftRef.current = "";
      branchDrafts.current = { saved: "", ephemeral: "" };
      setDraftState("");
      setPrivacy("saved");
      setSourceSelection(null);
      setContextEdited(false);
      setSelectedSourceIds([]);
      setDrillStack([]);
      setLectureState(null);
      setPausedLecture(null);
      setMindMapOpen(false);
    }
  };
  const prepareStartNew = () => {
    if (!canStartNew()) return false;
    clearUnsavedDraftForStartNew();
    return true;
  };
  const isStartNewBlockedRef = useRef(isStartNewBlocked);
  isStartNewBlockedRef.current = isStartNewBlocked;
  const prepareStartNewRef = useRef(prepareStartNew);
  prepareStartNewRef.current = prepareStartNew;
  useEffect(() => {
    if (!onStartNewGuardChange) return;
    onStartNewGuardChange({
      blocked: startNewBlocked,
      isBlocked: () => isStartNewBlockedRef.current(),
      confirm: () => prepareStartNewRef.current(),
    });
    return () => onStartNewGuardChange(null);
  }, [onStartNewGuardChange, startNewBlocked]);
  const firstQuestion = agent && display.messages.find(message => message.role === "user")?.text;
  const original = learningAttempt?.stemSnapshot || studyContext?.fragment || (firstQuestion ? readStudyDraft(firstQuestion).material : undefined);
  const home = agent && !display.messages.length && !original && !learningAttempt && !studyContext?.attemptId;
  const split = agent && !home && stageOpen && !effectiveParked;
  const showWelcome = home && !loading && !recoveryRequired;
  const hasReply = display.messages.some(message => message.role === "assistant");
  return <section ref={rootRef} inert={interactionDisabled} aria-label="学习对话" className={`flex h-full min-w-0 bg-surface ${agent ? "@container flex-col xl:flex-row" : ""} ${inset || agent ? "min-h-0 overflow-hidden" : "min-h-[400px] lg:min-h-0"}`}>
    <div className={home ? "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-bg py-3 sm:py-[clamp(1rem,6dvh,5rem)]" : split ? "grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,34%)_minmax(0,1fr)] @3xl:grid-cols-[minmax(0,1fr)_minmax(23rem,43%)] @3xl:grid-rows-1" : agent ? "flex min-h-0 min-w-0 flex-1 flex-col bg-bg" : "contents"}>
    <div className={`flex min-w-0 flex-col ${home ? "mx-auto w-full max-w-[740px] shrink-0 [&_[role=log]]:px-4 [&_[role=log]]:py-1" : split ? "row-start-2 min-h-0 flex-1 overflow-y-auto border-t border-line bg-bg [&>div:has(>[role=log])]:min-h-32 [&_[role=log]]:py-3 @3xl:col-start-2 @3xl:row-start-1 @3xl:border-t-0 @3xl:border-l @3xl:[&_[role=log]]:py-8" : agent ? "min-h-0 flex-1 overflow-y-auto [&>div:has(>[role=log])]:min-h-32" : "min-h-0 flex-1"} ${inset ? "" : agent ? "w-full" : "mx-auto w-full max-w-[720px]"}`}>
      {!embedded && !agent ? <div><TopBar label="对话顶栏"
        title={<Heading className="min-w-0 truncate text-ui-lg font-semibold text-text">{task?.title || initialTitle || (learningAttempt ? "练习辅导" : "对话")}</Heading>}
        actions={<TopBarTools label="对话工具">
          <button type="button" className={v3ui.toolbarButton} aria-expanded={contextOpen} aria-controls="exploration-context" aria-pressed={contextOpen} disabled={interactionDisabled} onClick={() => setContextOpen(!contextOpen)}><BookOpen size={14} aria-hidden /><span className="hidden sm:inline">{selectedSourceIds.length ? `${selectedSourceIds.length} 份材料` : "参考资料"}</span><span className="sr-only sm:hidden">参考资料</span></button>
          {!learningAttempt ? <Link href="/opening/agent?context=none" onClick={event => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            if (!canStartNew()) { event.preventDefault(); return; }
            if (onStartNew) {
              event.preventDefault();
              clearUnsavedDraftForStartNew();
              onStartNew();
            }
          }} className={v3ui.iconSm} aria-label="新对话" aria-disabled={startNewBlocked} title="新对话"><Plus size={15} aria-hidden /></Link> : null}
        </TopBarTools>} /></div> : null}
      {!agent && !embedded && !loading && !turns.length && !ephemeralMessages.length && Boolean(boundCourseId) ? <details className="mx-4 mt-2 rounded-panel border border-line/70 bg-surface px-3.5 py-2 text-xs text-text-2 sm:mx-5"><summary className="cursor-pointer py-0.5 font-medium text-text-2 hover:text-text">查看当前学习状态</summary><div className="pt-2"><LearnerStateCard courseId={boundCourseId ?? undefined} proactive /></div></details> : null}
      {studyContext ? <div className="space-y-1 border-b border-line/70 bg-surface-2/40 px-4 py-2 text-xs leading-5 text-text-2 sm:px-5">
        {learningAttempt ? <label className="flex flex-wrap items-center gap-2">帮助范围<select className="min-h-8 rounded-lg border border-line-strong bg-surface px-2 py-1 text-text" value={supportPurpose} disabled={pending} onChange={event => setSupportPurpose(event.target.value as typeof supportPurpose)}><option value="learning_help">数学思路或解答帮助</option>{supportPurpose === "exam_help" || studyContext?.purpose === "exam_help" ? <option value="exam_help">考前练习答疑</option> : null}<option value="language_support">仅忠实翻译与术语解释</option></select><span className="text-text-3">仅翻译与术语解释时，不给列式或解题步骤。</span></label> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 truncate">提问背景：{studyContext.label || (studyContext.activityId ? "当前学习单元" : studyContext.sourceId ? "指定材料" : "已绑定的课程")}{studyContext.page ? ` · 第 ${studyContext.page} 页` : ""}</p>
          {returnHref && !embedded ? <a href={returnHref} className="shrink-0 text-accent underline">返回原内容</a> : null}
        </div>
        {studyContext.fragment ? <p className="line-clamp-2 whitespace-pre-wrap border-l-2 border-line-strong pl-2 text-text-2">{studyContext.fragment}</p> : null}
        {diagnostics ? <dl aria-label="提问背景诊断" className="break-all">
          {studyContext.courseId ? <><dt>课程</dt><dd>{studyContext.courseId}</dd></> : null}
          {studyContext.activityId ? <><dt>活动 / 版本</dt><dd>{studyContext.activityId} / {studyContext.contentVersion ?? "未指定"}</dd></> : null}
          {studyContext.blockId ? <><dt>学习单元</dt><dd>{studyContext.blockId}</dd></> : null}
          {studyContext.sourceId ? <><dt>材料 / 版本</dt><dd>{studyContext.sourceId} / {studyContext.sourceVersion ?? "提交时当前版本"}</dd></> : null}
        </dl> : null}
      </div> : null}
      {contextProblem ? <p role="alert" className="mx-4 mt-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">{contextProblem}{returnHref ? <a href={returnHref} className="ml-2 underline">返回阅读</a> : null}</p> : null}
      {task ? <TaskContext task={task} api={api} disabled={pending || loading || recoveryRequired || interactionDisabled} onPrompt={setPrompt} /> : null}
      {!agent && (display.messages.length > 0 || Boolean(studyContext)) ? <div className="shrink-0 border-b border-line/70 px-4 py-1.5"><button type="button" className={v3ui.toolbarButton} disabled={interactionDisabled} aria-expanded={studyNoteOpen} onClick={() => setStudyNoteOpen(value => !value)}>记下我的理解或错因</button>{studyNoteOpen ? <div className="max-h-[50dvh] overflow-y-auto py-3"><StudyNoteComposer context={{ ...studyContext, label: studyContext?.label ?? initialTitle ?? "自由探索", fragment: undefined }} /></div> : null}</div> : null}
      {privacy === "ephemeral" ? <div className="shrink-0 border-b border-line px-4 py-2 text-xs leading-5 text-text-2" role="status">
        <p className="font-medium">临时对话从这里开始</p><p>本轮不接续已保存历史；只使用本标签页的临时消息、当前输入和所选背景。刷新后不会恢复。</p>
        {savedDisplay.messages.length ? <details><summary className="cursor-pointer py-1">先前保存记录（不参与本轮）· {savedDisplay.messages.length} 条</summary><div className="flex h-48 min-h-0"><MessageList messages={savedDisplay.messages} currentVersions={currentVersions} sourceNames={sourceNames} compact /></div></details> : null}
      </div> : null}
      {showWelcome ? <div className="mb-4 px-3 sm:px-4"><AgentGreeting /></div> : loading ? <div className="flex-1 p-5"><LoadingRows label="正在恢复学习上下文…" /></div> : recoveryRequired && !display.messages.length ? <p className="flex-1 px-5 py-6 text-sm text-text-2">学习上下文暂时无法恢复，请重新读取。</p> : <MessageList coveredReply={coveredReply} onUncover={() => setCoveredReply(null)} compact={inset} agent={agent} showExplanationControls={!agent || teachingOpen} objectHref={objectHref} studyMode={Boolean(learningAttempt || studyContext?.activityId)} queryAvailable={systemQueryAvailable} onStarter={prepareStarter} onAgentOpenReference={() => setContextOpen(true)} onAgentOpenImport={onAgentOpenImport} onAgentSwitchSuper={onAgentSwitchSuper} disabled={composerBusy || waitingForUnknown} retryTurnId={retryTarget?.assistantTurnId ?? null} onRetry={() => retryFailedTurn()} versionBadges={versionedDisplay.badges} hiddenVersionCount={versionedDisplay.hiddenCount} showAllVersions={showAllVersions} onToggleShowAllVersions={() => setShowAllVersions(value => !value)} onSelectVersion={handleSelectVersion} onRegenerate={!gradedReceiptBlocksSend && !unknownJob ? message => void handleRegenerateMessage(message) : undefined} onEditUserMessage={!gradedReceiptBlocksSend && !unknownJob ? handleEditUserMessage : undefined} pendingLabel={waitPhase === "normal" ? undefined : TURN_WAIT_COPY.slow} messages={versionedDisplay.visibleMessages} historyTruncated={display.historyTruncated} currentVersions={currentVersions} sourceNames={sourceNames} onPrompt={setPrompt} onReplyMode={prepareReplyMode} onQuickReply={prepareReplyMode} onSaveSnippet={saveSnippet} directSaveApi={embedded && studyContext ? api : undefined} onCreateCard={createCard} activeLectureMessageId={lectureState?.messageId ?? null} activeLectureStep={lectureState?.step ?? 0} lecturePlaying={lectureState?.playing ?? false} onStartLecture={(messageId, stepIndex = 0) => { setPausedLecture(null); setLectureState({ messageId, step: stepIndex, playing: true }); }} onLectureStepChange={stepIndex => setLectureState(current => current ? { ...current, step: stepIndex } : null)} onLecturePlayingChange={playing => setLectureState(current => current ? { ...current, playing } : null)} onExitLecture={() => setLectureState(null)} onLectureInterrupt={handleLectureInterrupt} onDrillTerm={openDrillForTerm} activeDrillTerm={currentDrillTerm?.term ?? null} activeDrillMessageId={currentDrillTerm?.sourceMessageId ?? null} onOpenMindMap={() => setMindMapOpen(true)} scrollToMessageId={scrollToMessageId} onScrolledToMessage={() => setScrollToMessageId(null)} />}
      {unknownJob && unknownRecovery ? <UnknownTurnNotice job={unknownJob} canRetry={unknownRecovery.canRetry} disabled={pending || loading || recoveryRequired || !retryQuestion} onRetry={prepareUnknownQuestion} /> : pending && !stoppingSaved ? (waitPhase === "stalled" ? <section aria-label="回答较慢" className="mx-5 mb-2 rounded-xl border border-warn/25 bg-warn-soft p-3 text-xs leading-6 text-warn">
        <p role="status">{privacy === "saved" && activeJobId ? TURN_WAIT_COPY.stalled : TURN_WAIT_COPY.stalledEphemeral}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {privacy === "saved" && activeJobId ? <button type="button" className={secondaryButtonClass} onClick={() => void retryStalledTurn()}>重试</button> : null}
          <button type="button" className={secondaryButtonClass} onClick={cancelCurrentTurn}>取消</button>
        </div>
      </section> : showingPendingReply ? null : <div className="mx-5 mb-2 py-2"><ThinkingText>{waitPhase === "slow" ? TURN_WAIT_COPY.slow : pendingHint || "正在思考…"}</ThinkingText></div>) : pendingHint ? <p role="status" className="mx-5 mb-2 border border-warn/30 bg-warn-soft px-3 py-2 text-xs leading-5 text-warn">{pendingHint}</p> : null}
      {autoSelectNotice ? (
        <div role="status" className="mx-5 mb-2 flex items-start justify-between gap-2 border border-accent/30 bg-accent-soft px-3 py-2 text-xs leading-5 text-accent">
          <p className="min-w-0 flex-1">{autoSelectNotice}</p>
          <button type="button" className="min-h-6 min-w-6 shrink-0 rounded px-1.5 py-0.5 text-accent underline decoration-accent/40 underline-offset-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setAutoSelectNotice(null)} aria-label="关闭自动选入提示">关闭</button>
        </div>
      ) : null}
      {error || recoveryRequired ? <div className="mx-5 mb-2 border border-danger/30 bg-danger/10 px-3 py-2">{error ? <p role="alert" className="text-xs leading-5 text-danger">{error}{error === TUTOR_MODEL_SETUP_MESSAGE ? <Link href={objectHref ? objectHref(MODEL_SETUP_HREF) : MODEL_SETUP_HREF} className="ml-2 font-medium underline underline-offset-2">去设置</Link> : null}</p> : null}{recoveryRequired ? <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={secondaryButtonClass} onClick={() => setReload((value) => value + 1)} disabled={loading}>重新读取对话</button>{pendingStopRecovery ? <button type="button" className={secondaryButtonClass} onClick={() => { pendingStop.current = null; setPendingStopRecovery(false); setRecoveryRequired(false); setPendingHint(""); publishLocalSubmissionStateRef.current(); }} disabled={loading}>继续提问</button> : null}</div> : null}</div> : null}
      {tutorActionError ? <p role="status" className="mx-5 mb-2 border border-warn/30 bg-warn-soft px-3 py-2 text-xs leading-5 text-warn">{tutorActionError}</p> : null}
      {practiceAnchor ? <div className="mx-5 mb-2 flex flex-wrap items-center gap-2">
        {practiceLink && topic && !pending && !loading && !recoveryRequired && !interactionDisabled ?
          <Link href={practiceLink} className="rounded bg-ink px-3 py-2 text-sm text-on-ink">做一道{matrixExerciseSkillLabel(topic)}题 · 自动批改</Link> : null}
        <MaterialPracticeHandoff key={JSON.stringify([conversationId,practiceAnchor])} anchor={practiceAnchor} originalConversationId={conversationId} disabled={pending || loading || recoveryRequired || interactionDisabled} /></div> : null}
      {tutorActions.length > 0 && learningAttempt ? (
        <div className="mx-5 mb-2 flex flex-wrap gap-1.5">
          {tutorActions.map((action) => action.kind === "delayed_retest"
            ? <Link key={action.kind} href="/opening/agent?panel=suggestions" className={secondaryButtonClass} title={action.reason} aria-disabled={pending || loading || recoveryRequired || interactionDisabled} onClick={event => { if (pending || loading || recoveryRequired || interactionDisabled) event.preventDefault(); }}>{tutorActionLabel(action.kind)}</Link>
            : action.kind === "independent_variant" ? <BoundAttemptPracticeHandoff key={learningAttempt.id+":"+(learningAttempt.observationId??"none")} attempt={learningAttempt} activityId={studyContext?.activityId ?? learningAttempt.contextAnchor?.activityId} originalConversationId={conversationId} disabled={pending || loading || recoveryRequired || interactionDisabled} />
            : <button key={action.kind} type="button" className={secondaryButtonClass} title={action.reason} disabled={pending || loading || recoveryRequired || interactionDisabled} onClick={() => handleTutorAction(action)}>{tutorActionLabel(action.kind)}</button>)}
        </div>
      ) : null}

      {gradedExplanation.available ? <div className="mx-5 mb-2">{gradedExplanation.focus ? <p data-attempt-step-focus={gradedExplanation.focus.kind} className="mb-1 text-sm text-text-2">{gradedExplanation.focus.description}{gradedExplanation.focus.kind !== "need_work" ? <span> 批改记录：「{gradedExplanation.focus.recordedClaim}」</span> : null}</p> : null}<button type="button" className={secondaryButtonClass}
        disabled={pending || loading || recoveryRequired || interactionDisabled || Boolean(unknownJob) || gradedReceiptBlocksSend || gradedExplainSubmitted}
        onClick={() => void explainGradedAttempt()}>讲解这次作答</button>
        {gradedExplanation.receipt?.phase === "submitted" ? <button type="button" className={secondaryButtonClass}
          disabled={pending || loading || interactionDisabled} onClick={() => setReload(value => value + 1)}>重新读取原讲解（不调用 AI）</button> : null}
      </div> : null}
      {gradedExplanation.recoveryMessage ? <p role="status" className="mx-5 mb-2 text-xs text-warn">{gradedExplanation.recoveryMessage}</p> : null}
      {learningAttempt?.spanExercise && capabilities.teachingLoop.api && capabilities.teachingLoop.ui && !loading ? <details className="mx-5 mb-2 text-xs text-text-2"><summary className="cursor-pointer py-1">调整本次学习：卡点、节奏与作答条件</summary><StudyIntentControls key={learningAttempt.id} attempt={learningAttempt} /></details> : null}
      {agent && proposalsEnabled && proposalState.error && !showProposalRail ? <div role="alert" className="mx-5 mb-2 space-y-2 text-sm text-warn"><p>{proposalState.error}</p><button type="button" className={secondaryButtonClass} disabled={proposalState.loading} onClick={() => void proposalState.refresh()}>重新读取建议</button></div> : null}
      {!agent && proposalsEnabled ? <details className="mx-5 mb-2 text-xs text-text-2"><summary className="cursor-pointer py-1">查看学习建议</summary><ProposalPanel state={proposalState} /></details> : null}
      {!learningAttempt ? <AiReadinessChecklist className="mx-4 mb-2" onBlockedChange={setAiBlocked} /> : null}
      {agent && pausedLecture && !pending && display.messages.some(message => message.id === pausedLecture.messageId) ? (
        <div className="mx-5 mb-2 flex items-center justify-between gap-2 rounded-panel border border-accent/25 bg-accent-soft/45 px-3 py-1.5 text-xs text-text">
          <span>已为你暂停互动讲解，随时可以接着往下听。</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className={v3ui.toolbarButton}
              onClick={() => {
                setLectureState({ messageId: pausedLecture.messageId, step: pausedLecture.step, playing: true });
                setPausedLecture(null);
              }}
            >
              <Play size={12} aria-hidden="true" />继续第 {pausedLecture.step + 1} 步
            </button>
            <button type="button" className={v3ui.quiet} onClick={() => setPausedLecture(null)}>关闭</button>
          </div>
        </div>
      ) : null}
      {draftUnavailable && privacy === "saved" ? <p role="status" className="mx-5 mb-2 text-xs leading-5 text-warn">问题会保留在当前页面；浏览器暂时无法保存，刷新或关闭前请先复制。</p> : null}
      {!effectiveParked && !contextProblem ? (
        <div className="mx-auto flex w-full max-w-[740px] shrink-0 flex-wrap items-center justify-between gap-1 px-3 sm:px-4">
          {!hasReply && !unknownJob ? (
            <div role="group" aria-label="本轮学习方式" className="flex items-center gap-1 rounded-ctl bg-studio-well">
              {(learningAttempt || studyContext?.attemptId || handoutScope
                ? [{ mode: "hint", label: "提示下一步", help: "只给提示" }, { mode: "explain", label: "展开讲解", help: "查看完整讲解，会记录帮助" }] as const
                : [{ mode: "hint", label: "自主学习", help: "只给提示" }, { mode: "think_together", label: "老师带学", help: "一起理思路" }] as const).map(item =>
                <button key={item.mode} type="button" aria-label={item.label} title={item.help} aria-pressed={modePrefill?.mode === item.mode}
                  disabled={composerBusy || waitingForUnknown} onClick={() => switchTeachingMode(item.mode)}
                  className="min-h-11 rounded-ctl px-2.5 text-sm text-text-2 hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50 aria-pressed:bg-studio-pine-soft aria-pressed:font-medium aria-pressed:text-studio-pine">
                  {item.label}
                </button>)}
            </div>
          ) : null}
          {agent && !home ? (
            <button type="button" className={v3ui.toolbarButton} aria-expanded={split} onClick={() => setStageOpen(open => !open)}>
              <BookOpen size={15} aria-hidden />
              {split ? "收起材料" : sheet.material ? "材料草稿" : original ? "查看原题" : "材料"}
            </button>
          ) : null}
          {lastReply?.role === "assistant" && !lastReply.systemQuery && lastReply.status === "complete" &&
            supportPurpose !== "language_support" && !unknownJob && coveredReply !== lastReply.id ? (
            <div role="group" aria-label="继续这道题" className="flex min-w-0 flex-wrap gap-1">
              <button type="button" disabled={composerBusy || waitingForUnknown}
                className="min-h-11 rounded-ctl px-2 text-sm font-medium text-studio-pine hover:bg-studio-well"
                onClick={() => {
                  setCoveredReply(lastReply.id);
                  setLectureState(null);
                  setMindMapOpen(false);
                  switchTeachingMode("hint");
                }}>遮住讲解，我来推</button>
              <button type="button" disabled={composerBusy || waitingForUnknown}
                className="min-h-11 rounded-ctl px-2 text-sm text-text-2 hover:bg-studio-well"
                onClick={() => void prepareReplyMode("explain")}>直接推导，别反问</button>
            </div>
          ) : null}
          {agent && hasReply && !unknownJob ? (
            <button type="button" className={v3ui.toolbarButton} aria-expanded={teachingOpen} onClick={() => setTeachingOpen(open => !open)}>
              {teachingOpen ? "收起讲解选项" : "讲解方式"}
            </button>
          ) : null}
          <VoiceTutor key={`voice:${privacy}`} messages={display.messages} disabled={composerBusy || waitingForUnknown} pending={pending}
            onText={text => {
              appendToQuestion(text);
              if (ordinaryQuestion && !modePrefill && !purposePrefill && !studyContext?.activityId) switchTeachingMode("think_together", true);
            }} />
          {agent ? (
            <DepthScalePopover
              disabled={composerBusy || waitingForUnknown}
              onApplyPrompt={hint => appendToQuestion(hint)}
            />
          ) : null}
          <StudyCanvas key={canvasScope ?? "ephemeral"} scope={canvasScope} material={sheet.material} original={original} question={sheet.question}
            onCreate={privacy === "saved" && !conversationId && !learningAttempt ? () => ensureConversation(true) : undefined}
            reopen={!!createdForCanvas && createdForCanvas === canvasScope}
            sources={requestSourceIds.map(id => sourceNames[id] ?? "所选资料")}
            disabled={composerBusy || waitingForUnknown}
            suggestion={lastReply?.role === "assistant" && lastReply.status === "complete" && !lastReply.systemQuery && coveredReply !== lastReply.id ? lastReply.text : undefined}
            onAppend={appendToQuestion} />
        </div>
      ) : null}
      {!unknownJob && hasReply && (!agent || teachingOpen) ? (
        <div
          role="group"
          aria-label="切换本轮讲解方式"
          className="mx-auto flex w-full max-w-[740px] flex-wrap items-center gap-1.5 px-3 pb-1 sm:px-4"
        >
          <span className="text-xs text-text-3">换种讲法：</span>
          {(
            learningAttempt || studyContext?.attemptId
              ? ([
                  { mode: "hint", label: "提示下一步" },
                  { mode: "explain", label: "直接完整讲透" },
                ] as const)
              : ([
                  { mode: "hint", label: "提示下一步" },
                  { mode: "think_together", label: "一起理思路" },
                  { mode: "explain", label: "直接完整讲透" },
                  { mode: "listen", label: "听我复述检验" },
                ] as const)
          ).map(option => {
            const active = modePrefill?.mode === option.mode;
            const switchDisabled =
              stoppingSaved ||
              loading ||
              deferredRefreshPending ||
              recoveryRequired ||
              waitingForUnknown ||
              interactionDisabled ||
              (pending && !stoppingSaved);
            return (
              <button
                key={option.mode}
                type="button"
                aria-pressed={active}
                disabled={switchDisabled}
                onClick={() => switchTeachingMode(option.mode)}
                className={`inline-flex min-h-8 items-center rounded-pill border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50 ${
                  active
                    ? "border-accent/45 bg-accent-soft text-accent"
                    : "border-line bg-surface text-text-2 hover:border-line-strong hover:text-text"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}
      <Composer questionMode={ordinaryQuestion} sendDisabled={uploadPending}
        allowDiscussion={agent && ordinaryQuestion && !studyContext?.activityId && studyContext?.purpose !== "exam_help"}
        emptyText={ordinaryQuestion && requestSourceIds.length ? "请帮我读懂所选题目或材料，说明题目条件和需要解决的问题；看不清的内容请让我确认。" : undefined}
        contextChips={ordinaryQuestion ? selectedSourceIds.map(id => ({ id, label: sourceNames[id] ?? "所选资料" })) : undefined}
        onRemoveContext={ordinaryQuestion && !studyContext?.sourceId ? id => { const next = selectedSourceIds.filter(sourceId => sourceId !== id); setSelectedSourceIds(next); setSourceSelection(next.length ? "selected" : "none"); if (!next.length) setCurrentPage(""); } : undefined}
        mentionOptions={ordinaryQuestion && !studyContext?.sourceId
          ? buildComposerMentionOptions(sources, membershipIds, selectedSourceIds.length)
          : undefined}
        onSelectMention={ordinaryQuestion && !studyContext?.sourceId ? id => { setSourceSelection("selected"); preserveEntrySelection.current = false; setSelectedSourceIds(current => addSelectedSourceIds(current, [id])); } : undefined}
        attachments={ordinaryQuestion && !agent ? <StartUploads api={api} sources={sources} courseId={boundCourseId} objectHref={objectHref} disabled={pending || loading || deferredRefreshPending || recoveryRequired || interactionDisabled} onBusyChange={setUploadPending} onUploaded={handleUploaded} /> : undefined}
        upload={ordinaryQuestion && !learningAttempt ? contextUpload : undefined}
        defaultMode={studyContext?.attemptId || studyContext?.activityId ? "hint" : undefined} compact={inset} key={`${retryDraftVersion}:${supportPurpose}`} draftId={draftId} practiceMode={Boolean(learningAttempt || studyContext?.attemptId)} history={composerHistory} material={agent ? sheet.material : undefined} draft={sheet.question} modePrefill={modePrefill} purposePrefill={purposePrefill} onClearIntentOverride={() => { setModePrefill(null); setPurposePrefill(null); }} intent={{ sourceSelection: materialMode, sourceIds: requestSourceIds, currentPage: pageIntentValue(currentPage), chunkId: studyContext?.chunkId }} onContext={() => setContextOpen(true)} contextLabel={materialMode === "none" ? "不用资料 · 不自动补入课程材料" : materialMode === "auto" ? (boundCourseId ? "自动参考本课资料" : "未绑定课程 · 自由交流") : assistantContextHint(selectedSourceIds)} onDraftChange={text => setDraft(studyDraft(sheet.material, text))} pending={pending && !stoppingSaved} disabled={stoppingSaved || loading || deferredRefreshPending || recoveryRequired || waitingForUnknown || interactionDisabled} contextBlocked={Boolean(contextProblem || studyContextError || (!learningAttempt && aiBlocked))} queryAvailable={systemQueryAvailable} privacy={privacy} onPrivacyChange={learningAttempt || studyContext?.attemptId ? undefined : changePrivacy} onCancel={cancelCurrentTurn} onSubmit={handleSubmit} />
    </div>
    {(home || split) && !effectiveParked ? <StudyStage compact={home} material={sheet.material} original={sheet.material ? undefined : original}
      sources={selectedSourceIds.map(id => ({ id, name: sourceNames[id] ?? "所选资料" }))} upload={contextUpload}
      disabled={composerBusy || waitingForUnknown} referenceOpen={contextOpen} onReference={() => setContextOpen(true)}
      onAnalyzeSources={
        onAgentAnalyzeSources && privacy === "saved" && selectedSourceIds.length > 0
          ? () =>
              onAgentAnalyzeSources({
                sourceIds: selectedSourceIds,
                courseId: boundCourseId ?? undefined,
                prompt: sheet.question.trim() || undefined,
              })
          : undefined
      }
      onChange={text => setDraft(studyDraft(text, sheet.question))} /> : null}
    {showWelcome ? (
      <div className="mx-auto w-full max-w-[740px] shrink-0 px-3 sm:px-4">
        <ExplorationEmptyState showGreeting={false} disabled={composerBusy || waitingForUnknown}
          onPrompt={setPrompt} onOpenReference={() => setContextOpen(true)}
          onOpenImport={onAgentOpenImport} onSwitchToSuper={onAgentSwitchSuper} />
        {!inset && !studyContext?.activityId ? <ExploreSavedDrafts /> : null}
      </div>
    ) : null}
    </div>
    {renderProposalRail ? <section aria-label="产出与待确认" className="flex w-full shrink-0 flex-col border-t border-line bg-bg/60 px-4 py-3 xl:w-(--layout-companion) xl:overflow-y-auto xl:border-l xl:border-t-0">
      <h2 id="agent-proposals-heading" className="hidden text-meta font-medium text-text-2 xl:block">待你确认 · {proposalState.total}</h2>
      <button type="button" className="flex min-h-11 items-center justify-between text-sm text-text-2 xl:hidden" aria-expanded={proposalRailOpen} aria-controls={`${draftId}-suggestions`} onClick={() => setProposalRailOpen(value => !value)}>待你确认 · {proposalState.total}<span>{proposalRailOpen ? "收起" : "展开"}</span></button>
      <div id={`${draftId}-suggestions`} className={`${proposalRailOpen ? "block" : "hidden"} max-h-72 overflow-y-auto xl:block xl:max-h-none`}><ProposalPanel state={proposalState} /></div>
    </section> : null}
    {showDrillRail ? (
      <FreeExploreSideSlot
        stack={drillStack}
        mobile={narrowExploreViewport}
        disabled={composerBusy || waitingForUnknown}
        onJumpBreadcrumb={index => setDrillStack(previous => previous.slice(0, index + 1))}
        onDrillTerm={(term, related) => openDrillForTerm(term, related)}
        onClose={() => setDrillStack([])}
        onAskPrompt={prompt => {
          setPrompt(prompt);
          if (narrowExploreViewport) setDrillStack([]);
        }}
        onSaveTermNote={canSaveCurrentDrillTerm ? term => {
          const source = display.messages.find(item => item.id === term.sourceMessageId);
          if (source && snippetSaveAvailability(source) === "available") {
            saveSnippet(source, { text: term.excerpt });
          }
        } : undefined}
        onCreateTermCard={canSaveCurrentDrillTerm ? term => {
          const source = display.messages.find(item => item.id === term.sourceMessageId);
          if (source && snippetSaveAvailability(source) === "available") {
            createCard(source, { text: term.excerpt });
          }
        } : undefined}
      />
    ) : null}
    {agent ? (
      <MindScapeModal
        open={mindMapOpen}
        graph={mindMapGraph}
        onClose={() => setMindMapOpen(false)}
        onSelectNode={node => setScrollToMessageId(node.messageId)}
        onExploreTerm={term => openDrillForTerm(term, mindMapGraph.nodes.flatMap(node =>
          node.term && node.messageId === term.sourceMessageId ? [node.term] : [],
        ))}
      />
    ) : null}
    {snippetDraft ? <SaveSnippetDialog draft={snippetDraft} conversationId={snippetDraft.input.savedTurnId ? conversationId : null} api={api} onClose={() => setSnippetDraft(null)} /> : null}
    {cardDraft ? <CreateCardDialog draft={cardDraft.input} api={api} onClose={() => setCardDraft(null)} /> : null}
    <ResponsiveInspector open={contextOpen} onClose={() => setContextOpen(false)} title="参考资料" id="exploration-context">
      <Link href="/opening/agent?panel=suggestions&tab=memory" className={`${secondaryButtonClass} mb-4`}>管理学习记忆</Link>
      <p className="mb-4 text-xs leading-6 text-text-2">{assistantContextHint(selectedSourceIds)}</p>
      {sourceRefreshError ? <div className="mb-3 space-y-2 text-xs text-warn"><p role="status">材料状态暂时无法读取；已保留上次状态，会继续核实，尚未标记为解析完成。</p><button type="button" className={secondaryButtonClass} onClick={() => { if (sourceRefresh.current) sourceRefresh.current.retry(); else void refreshSources().catch(() => setSourceRefreshError(true)); }}>重新读取材料状态</button></div> : null}
      {!learningAttempt && !studyContext?.sourceId ? <label className="mb-4 block space-y-2 text-xs text-text"><span>资料使用方式</span><select aria-label="资料使用方式" className="min-h-10 w-full rounded border border-text-3 bg-surface px-2" value={materialMode} disabled={pending || loading || interactionDisabled} onChange={event => { const mode = event.target.value as typeof materialMode; setSourceSelection(mode); if (mode !== "selected") setCurrentPage(""); }}><option value="auto">自动参考本课资料</option><option value="selected">仅用所选资料</option><option value="none">不用资料</option></select><p>{materialMode === "auto" ? (boundCourseId ? "自动查找本课程可读资料；回答后列出实际引用。" : "未绑定课程，不会自动补入课程资料。") : materialMode === "selected" ? "只检索你选择的资料；尚未选择时不能发送。" : "本轮不检索资料。已有对话文字仍可能包含先前讨论的内容。"}</p></label> : null}
      <UploadStrip controller={contextUpload} sources={sources} />
      {organizationError && boundCourseId ? <p role="status" className="mb-3 text-xs text-warn">课程资料关系暂时无法读取，不能据此判断本课没有资料。<button type="button" className={secondaryButtonClass} onClick={() => void refreshOrganization()}>重新读取</button></p> : null}
      <SourcePageControls
        sources={learningAttempt ? sources.filter((source) => learningAttempt.sourceIds.includes(source.id)) : sources}
        selectedSourceIds={selectedSourceIds}
        currentPage={currentPage}
        onSelectedSourceIdsChange={value => { setSourceSelection("selected"); preserveEntrySelection.current = false; setSelectedSourceIds(value); }}
        onCurrentPageChange={value => { setContextEdited(true); preserveEntrySelection.current = false; setCurrentPage(value); }}
        disabled={pending || loading || interactionDisabled}
        membershipSourceIds={learningAttempt || !boundCourseId ? null : membershipIds}
      />
      <Link className={`${secondaryButtonClass} mt-3 w-full justify-between`} href="/opening/library?tab=materials#upload">管理 / 上传材料<ArrowUpRight size={13} aria-hidden /></Link>
      <Link className={`${secondaryButtonClass} mt-5 w-full`} href="/opening/agent?panel=suggestions&tab=memory"><ShieldCheck size={14} aria-hidden />管理学习记忆</Link>
    </ResponsiveInspector>
  </section>;
}

