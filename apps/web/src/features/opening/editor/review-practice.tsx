"use client";

import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  FileCheck2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tone, ui } from "../design/ui";
import { useOpeningLocale, type OpeningLocale } from "../opening-copy";

export type ReviewPracticeStage = "core" | "followup";
export type ReviewPracticeCaseKind =
  | "multi_fix"
  | "no_change_needed"
  | "insufficient_evidence"
  | "both_valid";
export type ReviewClaimVerdict = "supported" | "contradicted" | "insufficient";
export type ReviewClaimAction = "keep" | "revise" | "accept_both" | "abstain";
export type ReviewSourcePermission = "readable" | "revoked" | "excluded";
export type ReviewSourceVersionState = "latest" | "stale";

export type ReviewBilingualText = {
  zh: string;
  en: string;
};

export type ReviewPracticePublicSource = {
  sourceId: string;
  title: ReviewBilingualText;
  version: string;
  latestReadableVersion: string | null;
  permission: ReviewSourcePermission;
  versionState: ReviewSourceVersionState;
  locator: string;
  excerpt: ReviewBilingualText;
  publishedAt: string;
};

export type ReviewPracticePublicClaim = {
  claimId: string;
  excerpt: ReviewBilingualText;
  draftCitationHint: ReviewBilingualText | null;
};

export type ReviewPracticePublicCase = {
  caseId: string;
  stage: ReviewPracticeStage;
  title: ReviewBilingualText;
  context: ReviewBilingualText;
  draftBody: ReviewBilingualText;
  claims: readonly ReviewPracticePublicClaim[];
  sources: readonly ReviewPracticePublicSource[];
};

export type ReviewClaimDecisionDraft = {
  verdict: ReviewClaimVerdict | null;
  action: ReviewClaimAction | null;
  selectedSourceIds: string[];
};

export type ReviewPracticeSubmitPayload = {
  caseId: string;
  elapsedMs: number;
  decisions: Array<{
    claimId: string;
    verdict: ReviewClaimVerdict;
    action: ReviewClaimAction;
    selectedSourceIds: string[];
  }>;
};

export type ReviewClaimIssue = {
  code:
    | "permission_revoked"
    | "permission_excluded"
    | "version_stale"
    | "unknown_source"
    | "missing_locator"
    | "wrong_locator"
    | "homologous_paraphrase";
  sourceIds: string[];
  message: ReviewBilingualText;
};

export type ReviewClaimEvaluation = {
  claimId: string;
  submittedVerdict: ReviewClaimVerdict | null;
  submittedAction: ReviewClaimAction | null;
  selectedSourceIds: string[];
  expectedVerdict: ReviewClaimVerdict;
  expectedActions: readonly ReviewClaimAction[];
  acceptableSourceIds: readonly string[];
  verdictMatched: boolean;
  actionMatched: boolean;
  locatorMatched: boolean | null;
  independentOriginCount: number;
  homologousParaphraseDetected: boolean;
  issues: ReviewClaimIssue[];
  explanation: ReviewBilingualText;
};

export type ReviewPracticeMetrics = {
  requiredFixHitRate: number | null;
  requiredFixHits: number;
  requiredFixTotal: number;
  falseEditRate: number | null;
  falseEditCount: number;
  originallyCorrectTotal: number;
  locatorAccuracyRate: number | null;
  locatorHits: number;
  locatorTotal: number;
  reasonableAbstentionRate: number | null;
  reasonableAbstentionHits: number;
  reasonableAbstentionTotal: number;
  elapsedMs: number;
};

export type ReviewPracticeFollowupGate = {
  unlocked: boolean;
  unlockAt: string | null;
  serverNowMs?: number;
};

export type ReviewPracticeListResponse = {
  cases: ReviewPracticePublicCase[];
  followupGate: ReviewPracticeFollowupGate;
};

export type ReviewPracticeEvaluationResult = {
  caseId: string;
  stage: ReviewPracticeStage;
  caseKind: ReviewPracticeCaseKind;
  evaluatedAt: string;
  metrics: ReviewPracticeMetrics;
  claims: ReviewClaimEvaluation[];
  followupGate?: ReviewPracticeFollowupGate;
};

export type ReviewPracticeApi = {
  listCases: () => Promise<ReviewPracticePublicCase[] | ReviewPracticeListResponse>;
  submitReview: (
    payload: ReviewPracticeSubmitPayload,
    options?: { signal?: AbortSignal },
  ) => Promise<ReviewPracticeEvaluationResult>;
};

const MAX_CLIENT_ELAPSED_MS = 86_400_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const GATE_BROADCAST_CHANNEL = "aistudy:review-practice-gate";
const CLOCK_SKEW_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 5_000, 5_000, 5_000] as const;
const NETWORK_RETRY_DELAYS_MS = [2_000, 5_000] as const;

type FollowupSyncReason = "focus" | "broadcast" | "post" | "timer" | "manual";

const SYNC_REASON_PRIORITY: Record<FollowupSyncReason, number> = {
  focus: 1,
  broadcast: 2,
  post: 3,
  timer: 4,
  manual: 5,
};

function mergeCasesMonotonic(
  prev: ReviewPracticePublicCase[],
  incoming: ReviewPracticePublicCase[],
): ReviewPracticePublicCase[] {
  if (incoming.some((item) => item.stage === "followup")) {
    return incoming;
  }
  const existingFollowup = prev.filter((item) => item.stage === "followup");
  if (existingFollowup.length === 0) {
    return incoming;
  }
  return [...incoming, ...existingFollowup];
}

function createGateTabInstanceId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function mergeFollowupGate(
  prev: ReviewPracticeFollowupGate,
  incoming: ReviewPracticeFollowupGate,
): ReviewPracticeFollowupGate {
  const unlocked = prev.unlocked || incoming.unlocked;
  let unlockAt = prev.unlockAt;
  if (incoming.unlockAt !== null) {
    if (prev.unlockAt === null) {
      unlockAt = incoming.unlockAt;
    } else {
      const prevMs = Date.parse(prev.unlockAt);
      const nextMs = Date.parse(incoming.unlockAt);
      if (Number.isFinite(nextMs) && (!Number.isFinite(prevMs) || nextMs < prevMs)) {
        unlockAt = incoming.unlockAt;
      }
    }
  }
  const serverNowMs =
    typeof incoming.serverNowMs === "number" && Number.isFinite(incoming.serverNowMs)
      ? prev.serverNowMs !== undefined
        ? Math.max(prev.serverNowMs, incoming.serverNowMs)
        : incoming.serverNowMs
      : prev.serverNowMs;
  return {
    unlocked,
    unlockAt,
    ...(serverNowMs !== undefined ? { serverNowMs } : {}),
  };
}

export class ReviewPracticeApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ReviewPracticeApiError";
    this.status = status;
  }
}

function parseFollowupGate(
  raw: unknown,
  cases: readonly ReviewPracticePublicCase[],
): ReviewPracticeFollowupGate {
  if (raw && typeof raw === "object") {
    const candidate = raw as { unlocked?: unknown; unlockAt?: unknown; serverNowMs?: unknown };
    if (typeof candidate.unlocked === "boolean") {
      const serverNowMs =
        typeof candidate.serverNowMs === "number" && Number.isFinite(candidate.serverNowMs)
          ? candidate.serverNowMs
          : undefined;
      return {
        unlocked: candidate.unlocked,
        unlockAt: typeof candidate.unlockAt === "string" ? candidate.unlockAt : null,
        ...(serverNowMs !== undefined ? { serverNowMs } : {}),
      };
    }
  }
  return {
    unlocked: cases.some((item) => item.stage === "followup"),
    unlockAt: null,
  };
}

export function createReviewPracticeApi(
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): ReviewPracticeApi {
  return {
    async listCases() {
      const response = await fetchImpl("/api/opening/review-practice", {
        method: "GET",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new ReviewPracticeApiError("LOAD_FAILED", response.status);
      }
      const data = (await response.json()) as {
        cases?: ReviewPracticePublicCase[];
        followupGate?: ReviewPracticeFollowupGate;
      };
      if (!Array.isArray(data.cases)) {
        throw new ReviewPracticeApiError("INVALID_LIST", response.status);
      }
      return {
        cases: data.cases,
        followupGate: parseFollowupGate(data.followupGate, data.cases),
      };
    },
    async submitReview(payload, options) {
      const response = await fetchImpl("/api/opening/review-practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(payload),
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) {
        let message = "SUBMIT_FAILED";
        try {
          const err = (await response.json()) as { error?: { message?: string } };
          if (err.error?.message) message = err.error.message;
        } catch {
          // Keep fallback error code when body is not JSON.
        }
        throw new ReviewPracticeApiError(message, response.status);
      }
      return (await response.json()) as ReviewPracticeEvaluationResult;
    },
  };
}

export function formatReviewElapsed(ms: number, locale: OpeningLocale): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const roundedSeconds = Math.round(safeMs / 1000);
  if (roundedSeconds < 60) {
    const tenths = (Math.floor(safeMs / 100 + 0.5) / 10).toFixed(1);
    return locale === "en" ? `${tenths} s` : `${tenths} 秒`;
  }
  const minutes = Math.floor(roundedSeconds / 60);
  const seconds = roundedSeconds % 60;
  return locale === "en"
    ? `${minutes}m ${String(seconds).padStart(2, "0")}s`
    : `${minutes} 分 ${String(seconds).padStart(2, "0")} 秒`;
}

const COPY = {
  zh: {
    heading: "帮这份稿子把关",
    isolationBanner: "练习副本 · 不会改动当前笔记与版本记录",
    close: "收起",
    loading: "正在载入练习稿件…",
    loadError: "暂时无法载入练习稿件，请稍后重试。",
    retryLoad: "重试",
    emptyStage: "当前分类暂无练习稿件。",
    stageAria: "练习阶段筛选",
    stageCore: "常规练习",
    stageFollowup: "陌生材料复测",
    caseSelectorAria: "选择练习稿件",
    draftHeading: "待审交接稿全文",
    sourcesHeading: "附带参考资料（先核权限、版本与页码）",
    sourceReadableLatest: "可读 · 最新",
    sourceStale: (latest: string | null) => (latest ? `旧版（最新为 ${latest}）` : "旧版"),
    sourceRevoked: "权限已撤回",
    sourceExcluded: "已排除引用",
    claimsHeading: "逐条核对断言",
    claimIndex: (index: number) => `断言 ${index}`,
    verdictLabel: "1. 依据判断",
    actionLabel: "2. 处置方式",
    locatorLabel: "3. 勾选支撑该判断的原文位置（可多选；无有效依据时留空）",
    verdicts: {
      supported: "原文支持",
      contradicted: "原文相悖",
      insufficient: "依据不足",
    } as Record<ReviewClaimVerdict, string>,
    actions: {
      keep: "保留原句",
      revise: "按证据修改",
      accept_both: "两种表述均可保留",
      abstain: "暂不签发（缺依据）",
    } as Record<ReviewClaimAction, string>,
    caseKinds: {
      multi_fix: "本稿类型：多处需改",
      no_change_needed: "本稿类型：无需修改",
      insufficient_evidence: "本稿类型：资料不足",
      both_valid: "本稿类型：两种说法均成立",
    } as Record<ReviewPracticeCaseKind, string>,
    submitButton: "提交审校判断",
    submitting: "正在评阅…",
    incompleteHint: (remaining: number) => `还有 ${remaining} 条断言未完成结论与处置选择`,
    submitErrorFallback: "提交审校判断失败，请稍后重试。",
    resultHeading: "本次审校结果",
    retryDraft: "重新练习此稿",
    metricRequiredFix: "该改处改对率",
    metricFalseEdit: "原本正确处误改率",
    metricLocator: "理由定位率",
    metricAbstention: "合理弃判率",
    metricElapsed: "本次耗时",
    noRequiredFixes: "本稿无须改动项",
    noOriginallyCorrect: "本稿无原句保留项",
    noLocatorNeeded: "本稿无须挂接原文项",
    noMissingEvidence: "本稿无缺证项",
    claimMatchedBadge: "判断准确",
    claimNeedsReviewBadge: "需复盘",
    locatorMatched: "原文位置准确",
    locatorMissed: "原文位置有误",
    locatorInvalidSource: "出处权限或版本无效",
    locatorNotRequired: "本条无须挂接可读原文",
    expectedSummary: (verdict: string, action: string) => `参考判断：${verdict} · ${action}`,
    expectedSourcesPrefix: "参考原文位置：",
    homologousBadge: "检测到同源转述",
    independentOrigins: (count: number) => `有效匹配独立来源 ${count} 份`,
    followupLockedPrompt: "完成任一核心练习满 7 天后解锁陌生材料复测。",
    followupLockedUntil: (date: string) => `隔周陌生材料复测将于 ${date} 解锁。`,
    loadingFollowup: "正在加载复测稿件…",
    followupSyncFailed: "复测稿件加载失败，当前作答已保留。",
    retryFollowupLoad: "重试加载复测稿",
    checkFollowupStatus: "刷新复测状态",
    formatElapsed: (ms: number) => formatReviewElapsed(ms, "zh"),
  },
  en: {
    heading: "Review a practice draft",
    isolationBanner: "Practice copy · never modifies your current note",
    close: "Hide",
    loading: "Loading practice drafts…",
    loadError: "Could not load practice drafts right now. Please retry.",
    retryLoad: "Retry",
    emptyStage: "No practice drafts available in this stage.",
    stageAria: "Practice stage filter",
    stageCore: "Core practice",
    stageFollowup: "Unfamiliar retest",
    caseSelectorAria: "Select a practice draft",
    draftHeading: "Handover draft text",
    sourcesHeading: "Attached sources (check access, version, and locator first)",
    sourceReadableLatest: "Readable · Latest",
    sourceStale: (latest: string | null) => (latest ? `Stale (latest ${latest})` : "Stale"),
    sourceRevoked: "Access revoked",
    sourceExcluded: "Excluded",
    claimsHeading: "Check each claim",
    claimIndex: (index: number) => `Claim ${index}`,
    verdictLabel: "1. Evidence verdict",
    actionLabel: "2. Release action",
    locatorLabel: "3. Select supporting source locator(s) (multi-select; leave empty if no valid source)",
    verdicts: {
      supported: "Supported",
      contradicted: "Contradicted",
      insufficient: "Insufficient",
    } as Record<ReviewClaimVerdict, string>,
    actions: {
      keep: "Keep as is",
      revise: "Revise by source",
      accept_both: "Allow both phrasings",
      abstain: "Hold release (abstain)",
    } as Record<ReviewClaimAction, string>,
    caseKinds: {
      multi_fix: "Draft type: Multiple fixes needed",
      no_change_needed: "Draft type: No change needed",
      insufficient_evidence: "Draft type: Insufficient evidence",
      both_valid: "Draft type: Both phrasings valid",
    } as Record<ReviewPracticeCaseKind, string>,
    submitButton: "Submit review",
    submitting: "Checking…",
    incompleteHint: (remaining: number) => `${remaining} claim(s) still need a verdict and action`,
    submitErrorFallback: "Could not submit your review. Please retry.",
    resultHeading: "Review summary",
    retryDraft: "Retry this draft",
    metricRequiredFix: "Required-fix hit rate",
    metricFalseEdit: "False-edit rate",
    metricLocator: "Locator accuracy",
    metricAbstention: "Reasonable abstention",
    metricElapsed: "Elapsed time",
    noRequiredFixes: "No fixes needed in draft",
    noOriginallyCorrect: "No valid claims to retain",
    noLocatorNeeded: "No locators required",
    noMissingEvidence: "No missing-evidence claims",
    claimMatchedBadge: "Accurate",
    claimNeedsReviewBadge: "Review",
    locatorMatched: "Locator accurate",
    locatorMissed: "Locator issue",
    locatorInvalidSource: "Invalid source access/version",
    locatorNotRequired: "No readable locator required",
    expectedSummary: (verdict: string, action: string) => `Reference: ${verdict} · ${action}`,
    expectedSourcesPrefix: "Reference locator(s): ",
    homologousBadge: "Same-origin paraphrase detected",
    independentOrigins: (count: number) => `${count} matched independent origin(s)`,
    followupLockedPrompt: "Complete any core draft to unlock the unfamiliar retest after 7 days.",
    followupLockedUntil: (date: string) => `Unfamiliar retest unlocks on ${date}.`,
    loadingFollowup: "Loading follow-up draft…",
    followupSyncFailed: "Could not load the follow-up draft. Your current answers are preserved.",
    retryFollowupLoad: "Retry loading follow-up",
    checkFollowupStatus: "Check unlock status",
    formatElapsed: (ms: number) => formatReviewElapsed(ms, "en"),
  },
} as const;

const VERDICT_ORDER: readonly ReviewClaimVerdict[] = ["supported", "contradicted", "insufficient"];
const ACTION_ORDER: readonly ReviewClaimAction[] = ["keep", "revise", "accept_both", "abstain"];

function pickText(text: ReviewBilingualText, locale: OpeningLocale): string {
  return locale === "en" ? text.en : text.zh;
}

function formatPercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function createEmptyDecisions(
  practiceCase: ReviewPracticePublicCase,
): Record<string, ReviewClaimDecisionDraft> {
  const initial: Record<string, ReviewClaimDecisionDraft> = {};
  for (const claim of practiceCase.claims) {
    initial[claim.claimId] = {
      verdict: null,
      action: null,
      selectedSourceIds: [],
    };
  }
  return initial;
}

function formatUnlockDate(iso: string): string {
  return iso.slice(0, 10);
}

function normalizeListResult(
  loaded: ReviewPracticePublicCase[] | ReviewPracticeListResponse,
): ReviewPracticeListResponse {
  if (Array.isArray(loaded)) {
    return {
      cases: loaded,
      followupGate: {
        unlocked: loaded.some((item) => item.stage === "followup"),
        unlockAt: null,
      },
    };
  }
  return {
    cases: loaded.cases,
    followupGate: parseFollowupGate(loaded.followupGate, loaded.cases),
  };
}

type Props = {
  api?: ReviewPracticeApi;
  initialCases?: ReviewPracticePublicCase[];
  initialFollowupGate?: ReviewPracticeFollowupGate;
  localeOverride?: OpeningLocale;
  onClose?: () => void;
};

export function ReviewPracticePanel({
  api: apiProp,
  initialCases,
  initialFollowupGate,
  localeOverride,
  onClose,
}: Props) {
  const { locale: activeLocale } = useOpeningLocale();
  const locale = localeOverride ?? activeLocale;
  const t = COPY[locale];

  const api = useMemo(() => apiProp ?? createReviewPracticeApi(), [apiProp]);
  const [cases, setCases] = useState<ReviewPracticePublicCase[]>(initialCases ?? []);
  const [followupGate, setFollowupGate] = useState<ReviewPracticeFollowupGate>(() => {
    if (initialFollowupGate) return initialFollowupGate;
    return {
      unlocked: Boolean(initialCases?.some((item) => item.stage === "followup")),
      unlockAt: null,
    };
  });
  const [loading, setLoading] = useState<boolean>(!initialCases);
  const [loadError, setLoadError] = useState<boolean>(false);
  const [followupSyncing, setFollowupSyncing] = useState<boolean>(false);
  const [followupSyncError, setFollowupSyncError] = useState<boolean>(false);
  const [followupCheckExhausted, setFollowupCheckExhausted] = useState<boolean>(false);
  const [followupScheduleNonce, setFollowupScheduleNonce] = useState<number>(0);
  const [stage, setStage] = useState<ReviewPracticeStage>("core");
  const [selectedCaseId, setSelectedCaseId] = useState<string>(
    () => initialCases?.find((item) => item.stage === "core")?.caseId ?? initialCases?.[0]?.caseId ?? "",
  );
  const [decisions, setDecisions] = useState<Record<string, ReviewClaimDecisionDraft>>(() => {
    const first = initialCases?.find((item) => item.stage === "core") ?? initialCases?.[0];
    return first ? createEmptyDecisions(first) : {};
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [result, setResult] = useState<ReviewPracticeEvaluationResult | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const startedAtRef = useRef<number>(Date.now());
  const stageRef = useRef<ReviewPracticeStage>(stage);
  stageRef.current = stage;
  const selectedCaseIdRef = useRef<string>(selectedCaseId);
  selectedCaseIdRef.current = selectedCaseId;
  const hasFollowupCases = useMemo(
    () => cases.some((item) => item.stage === "followup"),
    [cases],
  );
  const hasFollowupCasesRef = useRef<boolean>(hasFollowupCases);
  hasFollowupCasesRef.current = hasFollowupCases;
  const attemptEpochRef = useRef<number>(0);
  const submitAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const followupSyncInFlightRef = useRef<boolean>(false);
  const pendingFollowupResyncReasonRef = useRef<FollowupSyncReason | null>(null);
  const syncRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skewRetryCountRef = useRef<number>(0);
  const networkRetryCountRef = useRef<number>(0);
  const gateSyncSeqRef = useRef<number>(0);
  const lastAppliedCasesSeqRef = useRef<number>(0);
  const lastPostGateSeqRef = useRef<number>(0);
  const serverClockOffsetMsRef = useRef<number>(
    initialFollowupGate?.serverNowMs !== undefined
      ? initialFollowupGate.serverNowMs - Date.now()
      : 0,
  );
  const gateChannelRef = useRef<BroadcastChannel | null>(null);
  const tabInstanceIdRef = useRef<string | null>(null);
  if (tabInstanceIdRef.current === null) {
    tabInstanceIdRef.current = createGateTabInstanceId();
  }

  const recordServerClockOffset = useCallback((gate: ReviewPracticeFollowupGate) => {
    if (typeof gate.serverNowMs === "number" && Number.isFinite(gate.serverNowMs)) {
      serverClockOffsetMsRef.current = gate.serverNowMs - Date.now();
    }
  }, []);

  const clearSyncRetryTimer = useCallback(() => {
    if (syncRetryTimerRef.current !== null) {
      clearTimeout(syncRetryTimerRef.current);
      syncRetryTimerRef.current = null;
    }
  }, []);

  const cancelInFlightSubmit = useCallback(() => {
    attemptEpochRef.current += 1;
    if (submitAbortRef.current) {
      submitAbortRef.current.abort();
      submitAbortRef.current = null;
    }
    setSubmitting(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearSyncRetryTimer();
      attemptEpochRef.current += 1;
      if (submitAbortRef.current) {
        submitAbortRef.current.abort();
        submitAbortRef.current = null;
      }
    };
  }, [clearSyncRetryTimer]);

  const syncUnlockedFollowupCases = useCallback(
    async (options?: { reason?: FollowupSyncReason }) => {
      const reason: FollowupSyncReason = options?.reason ?? "timer";
      if (followupSyncInFlightRef.current) {
        const existing = pendingFollowupResyncReasonRef.current;
        if (existing === null || SYNC_REASON_PRIORITY[reason] >= SYNC_REASON_PRIORITY[existing]) {
          pendingFollowupResyncReasonRef.current = reason;
        }
        return;
      }
      if (reason === "manual") {
        clearSyncRetryTimer();
        skewRetryCountRef.current = 0;
        networkRetryCountRef.current = 0;
      }
      const startedSeq = ++gateSyncSeqRef.current;
      followupSyncInFlightRef.current = true;
      setFollowupSyncing(true);
      setFollowupSyncError(false);
      try {
        const raw = await api.listCases();
        if (!isMountedRef.current) return;
        const { cases: loaded, followupGate: nextGate } = normalizeListResult(raw);
        recordServerClockOffset(nextGate);
        const loadedHasFollowup = loaded.some((item) => item.stage === "followup");

        // Discard stale background GET responses that began before a newer GET or POST settled.
        if (
          (startedSeq < lastAppliedCasesSeqRef.current || startedSeq < lastPostGateSeqRef.current)
          && !loadedHasFollowup
        ) {
          return;
        }

        lastAppliedCasesSeqRef.current = Math.max(lastAppliedCasesSeqRef.current, startedSeq);
        if (loadedHasFollowup) {
          hasFollowupCasesRef.current = true;
        }
        setCases((prev) => mergeCasesMonotonic(prev, loaded));
        setFollowupGate((prev) => mergeFollowupGate(prev, nextGate));
        networkRetryCountRef.current = 0;

        if (nextGate.unlocked && loadedHasFollowup) {
          skewRetryCountRef.current = 0;
          setFollowupCheckExhausted(false);
          clearSyncRetryTimer();
        } else if (!nextGate.unlocked && nextGate.unlockAt) {
          const nextUnlockAtMs = Date.parse(nextGate.unlockAt);
          const hasServerNow =
            typeof nextGate.serverNowMs === "number" && Number.isFinite(nextGate.serverNowMs);
          const estimatedNowMs = hasServerNow
            ? nextGate.serverNowMs!
            : Date.now() + serverClockOffsetMsRef.current;
          const remainingMs = Number.isFinite(nextUnlockAtMs)
            ? nextUnlockAtMs - estimatedNowMs
            : 0;

          if (reason === "timer") {
            if (skewRetryCountRef.current < CLOCK_SKEW_RETRY_DELAYS_MS.length) {
              const minBackoff = CLOCK_SKEW_RETRY_DELAYS_MS[skewRetryCountRef.current]!;
              skewRetryCountRef.current += 1;
              const delayMs = Math.min(MAX_TIMEOUT_MS, Math.max(minBackoff, remainingMs));
              clearSyncRetryTimer();
              syncRetryTimerRef.current = setTimeout(() => {
                syncRetryTimerRef.current = null;
                void syncUnlockedFollowupCases({ reason: "timer" });
              }, delayMs);
            } else {
              setFollowupCheckExhausted(true);
            }
          } else if (reason === "manual") {
            if (hasServerNow && remainingMs > 0) {
              skewRetryCountRef.current = 0;
              setFollowupCheckExhausted(false);
              setFollowupScheduleNonce((value) => value + 1);
            } else {
              setFollowupCheckExhausted(true);
            }
          } else if (hasServerNow && remainingMs > 0) {
            setFollowupScheduleNonce((value) => value + 1);
          }
        } else if (nextGate.unlocked && !loadedHasFollowup) {
          setFollowupSyncError(true);
        }
      } catch {
        if (!isMountedRef.current) return;
        setFollowupSyncError(true);
        if (networkRetryCountRef.current < NETWORK_RETRY_DELAYS_MS.length) {
          const retryDelay = NETWORK_RETRY_DELAYS_MS[networkRetryCountRef.current]!;
          networkRetryCountRef.current += 1;
          clearSyncRetryTimer();
          syncRetryTimerRef.current = setTimeout(() => {
            syncRetryTimerRef.current = null;
            void syncUnlockedFollowupCases({ reason });
          }, retryDelay);
        }
      } finally {
        followupSyncInFlightRef.current = false;
        if (isMountedRef.current) {
          setFollowupSyncing(false);
          const pendingReason = pendingFollowupResyncReasonRef.current;
          if (pendingReason !== null) {
            pendingFollowupResyncReasonRef.current = null;
            if (!hasFollowupCasesRef.current || pendingReason === "manual") {
              void syncUnlockedFollowupCases({ reason: pendingReason });
            }
          }
        }
      }
    },
    [api, clearSyncRetryTimer, recordServerClockOffset],
  );

  useEffect(() => {
    if (followupGate.unlocked || !followupGate.unlockAt) return;
    const unlockAtMs = Date.parse(followupGate.unlockAt);
    if (!Number.isFinite(unlockAtMs)) return;

    skewRetryCountRef.current = 0;
    setFollowupCheckExhausted(false);
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const scheduleUnlockCheck = () => {
      if (cancelled) return;
      const estimatedServerNowMs = Date.now() + serverClockOffsetMsRef.current;
      const remainingMs = unlockAtMs - estimatedServerNowMs;
      if (remainingMs <= 0) {
        void syncUnlockedFollowupCases({ reason: "timer" });
        return;
      }
      const delayMs = Math.min(remainingMs, MAX_TIMEOUT_MS);
      timerId = setTimeout(() => {
        timerId = null;
        scheduleUnlockCheck();
      }, delayMs);
    };

    scheduleUnlockCheck();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      clearSyncRetryTimer();
    };
  }, [
    clearSyncRetryTimer,
    followupGate.unlockAt,
    followupGate.unlocked,
    followupScheduleNonce,
    syncUnlockedFollowupCases,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleTabResume = () => {
      if (document.visibilityState === "hidden") return;
      if (!hasFollowupCasesRef.current) {
        void syncUnlockedFollowupCases({ reason: "focus" });
      }
    };
    window.addEventListener("focus", handleTabResume);
    document.addEventListener("visibilitychange", handleTabResume);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(GATE_BROADCAST_CHANNEL);
        gateChannelRef.current = channel;
        channel.onmessage = (event: MessageEvent) => {
          const payload = event.data as { senderId?: unknown } | null | undefined;
          if (payload && payload.senderId === tabInstanceIdRef.current) {
            return;
          }
          if (!hasFollowupCasesRef.current) {
            void syncUnlockedFollowupCases({ reason: "broadcast" });
          }
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      window.removeEventListener("focus", handleTabResume);
      document.removeEventListener("visibilitychange", handleTabResume);
      if (channel) {
        if (gateChannelRef.current === channel) {
          gateChannelRef.current = null;
        }
        channel.close();
      }
    };
  }, [syncUnlockedFollowupCases]);

  const loadCases = useCallback(() => {
    cancelInFlightSubmit();
    clearSyncRetryTimer();
    skewRetryCountRef.current = 0;
    networkRetryCountRef.current = 0;
    setFollowupSyncError(false);
    setFollowupCheckExhausted(false);
    setReloadToken((value) => value + 1);
  }, [cancelInFlightSubmit, clearSyncRetryTimer]);

  useEffect(() => {
    if (initialCases && reloadToken === 0) return;
    let active = true;
    const startedSeq = ++gateSyncSeqRef.current;
    setLoading(true);
    setLoadError(false);
    api.listCases()
      .then((raw) => {
        if (!active) return;
        const { cases: loaded, followupGate: nextGate } = normalizeListResult(raw);
        recordServerClockOffset(nextGate);
        const loadedHasFollowup = loaded.some((item) => item.stage === "followup");
        const isStaleLoad =
          startedSeq < lastAppliedCasesSeqRef.current || startedSeq < lastPostGateSeqRef.current;

        if (!isStaleLoad || loadedHasFollowup) {
          lastAppliedCasesSeqRef.current = Math.max(lastAppliedCasesSeqRef.current, startedSeq);
          if (loadedHasFollowup) {
            hasFollowupCasesRef.current = true;
          }
          setCases((prev) => mergeCasesMonotonic(prev, loaded));
        } else {
          setCases((prev) => (prev.length === 0 ? loaded : mergeCasesMonotonic(prev, loaded)));
        }

        setFollowupGate((prev) => mergeFollowupGate(prev, nextGate));

        if (!isStaleLoad || !selectedCaseIdRef.current) {
          const nextStage: ReviewPracticeStage =
            stageRef.current === "followup" && !nextGate.unlocked && !hasFollowupCasesRef.current
              ? "core"
              : stageRef.current;
          if (nextStage !== stageRef.current) {
            setStage(nextStage);
          }
          const firstInStage = loaded.find((item) => item.stage === nextStage) ?? loaded[0];
          if (firstInStage) {
            setSelectedCaseId(firstInStage.caseId);
            setDecisions(createEmptyDecisions(firstInStage));
            startedAtRef.current = Date.now();
          }
          if (!isStaleLoad) {
            setResult(null);
            setSubmitError("");
          }
        }
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, initialCases, recordServerClockOffset, reloadToken]);

  const stageCases = useMemo(
    () => cases.filter((item) => item.stage === stage),
    [cases, stage],
  );

  const activeCase = useMemo(
    () => stageCases.find((item) => item.caseId === selectedCaseId) ?? stageCases[0] ?? null,
    [selectedCaseId, stageCases],
  );

  const resetCase = useCallback(
    (nextCase: ReviewPracticePublicCase) => {
      cancelInFlightSubmit();
      setSelectedCaseId(nextCase.caseId);
      setDecisions(createEmptyDecisions(nextCase));
      setResult(null);
      setSubmitError("");
      startedAtRef.current = Date.now();
    },
    [cancelInFlightSubmit],
  );

  const selectCase = useCallback(
    (nextCase: ReviewPracticePublicCase) => {
      if (nextCase.caseId === activeCase?.caseId || nextCase.caseId === selectedCaseId) {
        return;
      }
      resetCase(nextCase);
    },
    [activeCase?.caseId, resetCase, selectedCaseId],
  );

  const handleStageChange = useCallback(
    (nextStage: ReviewPracticeStage) => {
      if (nextStage === stage) {
        return;
      }
      if (nextStage === "followup" && (!followupGate.unlocked || !hasFollowupCases)) {
        return;
      }
      cancelInFlightSubmit();
      setStage(nextStage);
      const nextCase = cases.find((item) => item.stage === nextStage);
      if (nextCase) {
        setSelectedCaseId(nextCase.caseId);
        setDecisions(createEmptyDecisions(nextCase));
        setResult(null);
        setSubmitError("");
        startedAtRef.current = Date.now();
      } else {
        setSelectedCaseId("");
        setDecisions({});
        setResult(null);
        setSubmitError("");
      }
    },
    [cancelInFlightSubmit, cases, followupGate.unlocked, hasFollowupCases, stage],
  );

  const invalidateEvaluation = useCallback(() => {
    cancelInFlightSubmit();
    setResult(null);
    setSubmitError("");
  }, [cancelInFlightSubmit]);

  function updateClaimVerdict(claimId: string, verdict: ReviewClaimVerdict) {
    if (decisions[claimId]?.verdict === verdict) return;
    invalidateEvaluation();
    setDecisions((prev) => ({
      ...prev,
      [claimId]: {
        verdict,
        action: prev[claimId]?.action ?? null,
        selectedSourceIds: prev[claimId]?.selectedSourceIds ?? [],
      },
    }));
  }

  function updateClaimAction(claimId: string, action: ReviewClaimAction) {
    if (decisions[claimId]?.action === action) return;
    invalidateEvaluation();
    setDecisions((prev) => ({
      ...prev,
      [claimId]: {
        verdict: prev[claimId]?.verdict ?? null,
        action,
        selectedSourceIds: prev[claimId]?.selectedSourceIds ?? [],
      },
    }));
  }

  function toggleClaimSource(claimId: string, sourceId: string) {
    invalidateEvaluation();
    setDecisions((prev) => {
      const current = prev[claimId] ?? { verdict: null, action: null, selectedSourceIds: [] };
      const exists = current.selectedSourceIds.includes(sourceId);
      const nextIds = exists
        ? current.selectedSourceIds.filter((id) => id !== sourceId)
        : [...current.selectedSourceIds, sourceId];
      return {
        ...prev,
        [claimId]: {
          ...current,
          selectedSourceIds: nextIds,
        },
      };
    });
  }

  const remainingClaims = useMemo(() => {
    if (!activeCase) return 0;
    return activeCase.claims.filter((claim) => {
      const draft = decisions[claim.claimId];
      return !draft?.verdict || !draft?.action;
    }).length;
  }, [activeCase, decisions]);

  async function handleSubmit() {
    if (!activeCase || submitting || remainingClaims > 0) return;
    const epoch = attemptEpochRef.current + 1;
    attemptEpochRef.current = epoch;
    if (submitAbortRef.current) {
      submitAbortRef.current.abort();
    }
    const controller = new AbortController();
    submitAbortRef.current = controller;

    const submittedCaseId = activeCase.caseId;
    setSubmitting(true);
    setSubmitError("");
    const elapsedMs = Math.min(MAX_CLIENT_ELAPSED_MS, Math.max(0, Date.now() - startedAtRef.current));
    try {
      const evaluated = await api.submitReview(
        {
          caseId: submittedCaseId,
          elapsedMs,
          decisions: activeCase.claims.map((claim) => {
            const draft = decisions[claim.claimId]!;
            return {
              claimId: claim.claimId,
              verdict: draft.verdict!,
              action: draft.action!,
              selectedSourceIds: draft.selectedSourceIds,
            };
          }),
        },
        { signal: controller.signal },
      );
      if (epoch !== attemptEpochRef.current || evaluated.caseId !== submittedCaseId) {
        return;
      }
      setResult(evaluated);
      if (evaluated.stage === "core" && gateChannelRef.current) {
        try {
          gateChannelRef.current.postMessage({
            type: "core_submitted",
            senderId: tabInstanceIdRef.current,
            followupGate: evaluated.followupGate ?? null,
          });
        } catch {
          // Ignore BroadcastChannel errors in restricted contexts.
        }
      }
      if (evaluated.followupGate) {
        gateSyncSeqRef.current += 1;
        lastPostGateSeqRef.current = gateSyncSeqRef.current;
        recordServerClockOffset(evaluated.followupGate);
        setFollowupGate((prev) => mergeFollowupGate(prev, evaluated.followupGate!));
        if (evaluated.followupGate.unlocked && !hasFollowupCasesRef.current) {
          void syncUnlockedFollowupCases({ reason: "post" });
        }
      }
    } catch (error) {
      if (epoch !== attemptEpochRef.current || controller.signal.aborted) {
        return;
      }
      if (error instanceof ReviewPracticeApiError && error.message !== "SUBMIT_FAILED") {
        setSubmitError(error.message);
      } else {
        setSubmitError(t.submitErrorFallback);
      }
    } finally {
      if (epoch === attemptEpochRef.current) {
        if (submitAbortRef.current === controller) {
          submitAbortRef.current = null;
        }
        setSubmitting(false);
      }
    }
  }

  function sourceBadge(source: ReviewPracticePublicSource): { label: string; className: string } {
    if (source.permission === "revoked") {
      return { label: t.sourceRevoked, className: tone.danger };
    }
    if (source.permission === "excluded") {
      return { label: t.sourceExcluded, className: tone.danger };
    }
    if (source.versionState === "stale") {
      return {
        label: t.sourceStale(source.latestReadableVersion),
        className: tone.warning,
      };
    }
    return { label: t.sourceReadableLatest, className: tone.success };
  }

  const sourceById = useMemo(() => {
    const map = new Map<string, ReviewPracticePublicSource>();
    if (activeCase) {
      for (const source of activeCase.sources) {
        map.set(source.sourceId, source);
      }
    }
    return map;
  }, [activeCase]);

  const claimEvaluationById = useMemo(() => {
    const map = new Map<string, ReviewClaimEvaluation>();
    if (result) {
      for (const item of result.claims) {
        map.set(item.claimId, item);
      }
    }
    return map;
  }, [result]);

  return (
    <section
      className="space-y-4 rounded-xl border border-accent/30 bg-bg/80 p-3.5 text-text"
      aria-labelledby="review-practice-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCheck2 aria-hidden="true" size={16} className="text-accent" />
          <h3 id="review-practice-heading" className="text-sm font-semibold text-text">
            {t.heading}
          </h3>
        </div>
        {onClose ? (
          <button type="button" className={ui.quiet} onClick={onClose}>
            <X aria-hidden="true" size={14} />
            {t.close}
          </button>
        ) : null}
      </div>

      <p
        role="note"
        className="flex items-center gap-2 rounded-xl border border-accent/30 bg-accent-soft/70 px-3 py-2 text-xs font-medium text-text"
      >
        <ShieldCheck aria-hidden="true" size={14} className="shrink-0 text-accent" />
        <span>{t.isolationBanner}</span>
      </p>

      {loading ? (
        <p role="status" className="text-xs text-text-3">
          {t.loading}
        </p>
      ) : loadError ? (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          <span>{t.loadError}</span>
          <button type="button" className={ui.quiet} onClick={loadCases}>
            <RefreshCw aria-hidden="true" size={13} />
            {t.retryLoad}
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-2">
            <div className={ui.segment} role="group" aria-label={t.stageAria}>
              <button
                type="button"
                aria-pressed={stage === "core"}
                className={ui.segmentItem}
                onClick={() => handleStageChange("core")}
              >
                {t.stageCore}
              </button>
              <button
                type="button"
                aria-pressed={stage === "followup"}
                aria-describedby={
                  !(followupGate.unlocked && hasFollowupCases)
                    ? "review-practice-followup-gate-note"
                    : undefined
                }
                disabled={!(followupGate.unlocked && hasFollowupCases)}
                className={`${ui.segmentItem} disabled:cursor-not-allowed disabled:opacity-60`}
                onClick={() => handleStageChange("followup")}
              >
                {!(followupGate.unlocked && hasFollowupCases) ? (
                  <Lock aria-hidden="true" size={12} className="mr-1 inline-block align-text-bottom" />
                ) : null}
                {t.stageFollowup}
              </button>
            </div>
            {!(followupGate.unlocked && hasFollowupCases) ? (
              followupSyncError ? (
                <div
                  id="review-practice-followup-gate-note"
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/40 bg-warn-soft/60 px-2.5 py-1.5 text-xs text-text"
                >
                  <span>{t.followupSyncFailed}</span>
                  <button
                    type="button"
                    className={ui.quiet}
                    disabled={followupSyncing}
                    onClick={() => void syncUnlockedFollowupCases({ reason: "manual" })}
                  >
                    <RefreshCw aria-hidden="true" size={12} />
                    {t.retryFollowupLoad}
                  </button>
                </div>
              ) : (
                <div
                  id="review-practice-followup-gate-note"
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-text-2"
                >
                  <span className="flex items-center gap-1.5">
                    <Lock aria-hidden="true" size={12} className="shrink-0 text-text-3" />
                    <span>
                      {followupGate.unlocked
                        ? t.loadingFollowup
                        : followupGate.unlockAt
                          ? t.followupLockedUntil(formatUnlockDate(followupGate.unlockAt))
                          : t.followupLockedPrompt}
                    </span>
                  </span>
                  {!followupGate.unlocked && followupCheckExhausted ? (
                    <button
                      type="button"
                      className={ui.quiet}
                      disabled={followupSyncing}
                      onClick={() => void syncUnlockedFollowupCases({ reason: "manual" })}
                    >
                      <RefreshCw aria-hidden="true" size={12} />
                      {t.checkFollowupStatus}
                    </button>
                  ) : null}
                </div>
              )
            ) : null}
          </div>

          {stageCases.length === 0 || !activeCase ? (
            <p className="text-xs text-text-3">{t.emptyStage}</p>
          ) : (
            <>
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label={t.caseSelectorAria}
              >
                {stageCases.map((item) => {
                  const selected = item.caseId === activeCase.caseId;
                  return (
                    <button
                      key={item.caseId}
                      type="button"
                      aria-pressed={selected}
                      className={`rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        selected
                          ? "border-accent/50 bg-accent-soft text-accent"
                          : "border-line bg-surface text-text-2 hover:bg-surface-2/60 hover:text-text"
                      }`}
                      onClick={() => selectCase(item)}
                    >
                      {pickText(item.title, locale)}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-text-2">
                  <BookOpenCheck aria-hidden="true" size={14} className="text-accent" />
                  <span>{t.draftHeading}</span>
                </div>
                <p className="text-xs leading-5 text-text-3">
                  {pickText(activeCase.context, locale)}
                </p>
                <p className="rounded-lg bg-bg/70 px-3 py-2.5 text-xs leading-6 text-text">
                  {pickText(activeCase.draftBody, locale)}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-text-2">{t.sourcesHeading}</p>
                <ul className="space-y-2">
                  {activeCase.sources.map((source) => {
                    const badge = sourceBadge(source);
                    const restricted = source.permission !== "readable";
                    return (
                      <li
                        key={source.sourceId}
                        className="space-y-1.5 rounded-xl border border-line bg-surface p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-medium text-text">
                            {restricted ? (
                              <Lock
                                aria-hidden="true"
                                size={12}
                                className="mr-1 inline-block text-danger"
                              />
                            ) : null}
                            {pickText(source.title, locale)}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-pill bg-surface-2 px-2 py-0.5 tabular-nums text-text-2">
                              {source.version} · {source.locator}
                            </span>
                            <span className={`${ui.badge} ${badge.className}`}>
                              {badge.label}
                            </span>
                          </div>
                        </div>
                        <p className="leading-5 text-text-2">
                          {pickText(source.excerpt, locale)}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-medium text-text-2">{t.claimsHeading}</p>
                <ol className="space-y-3">
                  {activeCase.claims.map((claim, index) => {
                    const draft = decisions[claim.claimId] ?? {
                      verdict: null,
                      action: null,
                      selectedSourceIds: [],
                    };
                    const evaluated = claimEvaluationById.get(claim.claimId) ?? null;

                    return (
                      <li
                        key={claim.claimId}
                        className="space-y-3 rounded-xl border border-line bg-surface p-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-accent">
                              {t.claimIndex(index + 1)}
                            </span>
                            {claim.draftCitationHint ? (
                              <span className="text-text-3">
                                {pickText(claim.draftCitationHint, locale)}
                              </span>
                            ) : null}
                          </div>
                          <p className="leading-6 text-text">
                            {pickText(claim.excerpt, locale)}
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <p className="font-medium text-text-2">{t.verdictLabel}</p>
                          <div
                            className="grid grid-cols-3 gap-1.5"
                            role="group"
                            aria-label={`${t.claimIndex(index + 1)} ${t.verdictLabel}`}
                          >
                            {VERDICT_ORDER.map((verdict) => {
                              const active = draft.verdict === verdict;
                              return (
                                <button
                                  key={verdict}
                                  type="button"
                                  aria-pressed={active}
                                  className={`min-h-8 rounded-lg border px-2 py-1.5 text-center text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                    active
                                      ? "border-accent/50 bg-accent-soft text-accent"
                                      : "border-line bg-bg/70 text-text-2 hover:text-text"
                                  }`}
                                  onClick={() => updateClaimVerdict(claim.claimId, verdict)}
                                >
                                  {t.verdicts[verdict]}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <p className="font-medium text-text-2">{t.actionLabel}</p>
                          <div
                            className="grid grid-cols-2 gap-1.5"
                            role="group"
                            aria-label={`${t.claimIndex(index + 1)} ${t.actionLabel}`}
                          >
                            {ACTION_ORDER.map((action) => {
                              const active = draft.action === action;
                              return (
                                <button
                                  key={action}
                                  type="button"
                                  aria-pressed={active}
                                  className={`min-h-8 rounded-lg border px-2 py-1.5 text-center text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                    active
                                      ? "border-accent/50 bg-accent-soft text-accent"
                                      : "border-line bg-bg/70 text-text-2 hover:text-text"
                                  }`}
                                  onClick={() => updateClaimAction(claim.claimId, action)}
                                >
                                  {t.actions[action]}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <fieldset className="space-y-1.5">
                          <legend className="font-medium text-text-2">{t.locatorLabel}</legend>
                          <div className="space-y-1.5 pt-1">
                            {activeCase.sources.map((source) => {
                              const checked = draft.selectedSourceIds.includes(source.sourceId);
                              const badge = sourceBadge(source);
                              return (
                                <label
                                  key={source.sourceId}
                                  className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                                    checked
                                      ? "border-accent/40 bg-accent-soft/50"
                                      : "border-line bg-bg/50 hover:bg-surface-2/40"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    className="mt-0.5 accent-accent"
                                    checked={checked}
                                    onChange={() =>
                                      toggleClaimSource(claim.claimId, source.sourceId)
                                    }
                                  />
                                  <span className="min-w-0 flex-1 space-y-0.5">
                                    <span className="block font-medium text-text">
                                      {pickText(source.title, locale)}
                                    </span>
                                    <span className="flex flex-wrap items-center gap-1.5 text-text-3">
                                      <span className="tabular-nums">
                                        {source.version} · {source.locator}
                                      </span>
                                      <span className={`${ui.badge} ${badge.className}`}>
                                        {badge.label}
                                      </span>
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </fieldset>

                        {evaluated ? (() => {
                          const hasInvalidSourceIssue = evaluated.issues.some(
                            (issue) =>
                              issue.code === "permission_revoked"
                              || issue.code === "permission_excluded"
                              || issue.code === "version_stale"
                              || issue.code === "unknown_source",
                          );
                          const claimPassed =
                            evaluated.verdictMatched
                            && evaluated.actionMatched
                            && evaluated.locatorMatched !== false
                            && !hasInvalidSourceIssue;
                          const locatorStatusText = hasInvalidSourceIssue
                            ? t.locatorInvalidSource
                            : evaluated.locatorMatched === null
                              ? t.locatorNotRequired
                              : evaluated.locatorMatched
                                ? t.locatorMatched
                                : t.locatorMissed;

                          return (
                            <div
                              className={`space-y-2 rounded-xl border p-3 ${
                                claimPassed
                                  ? "border-accent/40 bg-accent-soft/50"
                                  : "border-warn/40 bg-warn-soft/50"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="inline-flex items-center gap-1 font-semibold text-text">
                                  {claimPassed ? (
                                    <CheckCircle2
                                      aria-hidden="true"
                                      size={14}
                                      className="text-accent"
                                    />
                                  ) : (
                                    <AlertTriangle
                                      aria-hidden="true"
                                      size={14}
                                      className="text-warn"
                                    />
                                  )}
                                  {claimPassed
                                    ? t.claimMatchedBadge
                                    : t.claimNeedsReviewBadge}
                                </span>
                                <span className="tabular-nums text-text-2">
                                  {locatorStatusText}
                                </span>
                              </div>

                              {evaluated.homologousParaphraseDetected ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={`${ui.badge} ${tone.warning}`}>
                                    {t.homologousBadge}
                                  </span>
                                  <span className="tabular-nums text-text-2">
                                    {t.independentOrigins(evaluated.independentOriginCount)}
                                  </span>
                                </div>
                              ) : null}

                              {evaluated.issues.length > 0 ? (
                                <ul className="list-disc space-y-1 pl-4 text-text-2">
                                  {evaluated.issues.map((issue) => (
                                    <li key={`${issue.code}-${issue.sourceIds.join(",")}`}>
                                      {pickText(issue.message, locale)}
                                    </li>
                                  ))}
                                </ul>
                              ) : null}

                              <p className="font-medium text-text">
                                {t.expectedSummary(
                                  t.verdicts[evaluated.expectedVerdict],
                                  evaluated.expectedActions
                                    .map((item) => t.actions[item])
                                    .join(" / "),
                                )}
                              </p>

                              {evaluated.acceptableSourceIds.length > 0 ? (
                                <p className="tabular-nums text-text-2">
                                  {t.expectedSourcesPrefix}
                                  {evaluated.acceptableSourceIds
                                    .map((sourceId) => {
                                      const source = sourceById.get(sourceId);
                                      return source
                                        ? `${pickText(source.title, locale)} (${source.version} ${source.locator})`
                                        : sourceId;
                                    })
                                    .join("；")}
                                </p>
                              ) : null}

                              <p className="leading-5 text-text-2">
                                {pickText(evaluated.explanation, locale)}
                              </p>
                            </div>
                          );
                        })() : null}
                      </li>
                    );
                  })}
                </ol>
              </div>

              {submitError ? (
                <p
                  role="alert"
                  className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
                >
                  {submitError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2">
                {remainingClaims > 0 ? (
                  <p className="tabular-nums text-xs text-text-3">
                    {t.incompleteHint(remainingClaims)}
                  </p>
                ) : (
                  <span />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {result ? (
                    <button
                      type="button"
                      className={ui.quiet}
                      disabled={submitting}
                      onClick={() => resetCase(activeCase)}
                    >
                      <RotateCcw aria-hidden="true" size={14} />
                      {t.retryDraft}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={ui.primary}
                    disabled={submitting || remainingClaims > 0}
                    onClick={() => void handleSubmit()}
                  >
                    {submitting ? t.submitting : t.submitButton}
                  </button>
                </div>
              </div>

              {result && result.caseId === activeCase.caseId ? (
                <section
                  aria-label={t.resultHeading}
                  className="space-y-3 rounded-xl border border-accent/40 bg-surface p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-text">{t.resultHeading}</h4>
                    <span className={`${ui.badge} ${tone.neutral}`}>
                      {t.caseKinds[result.caseKind]}
                    </span>
                  </div>

                  <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-line bg-bg/70 p-2.5">
                      <dt className="text-xs text-text-3">{t.metricRequiredFix}</dt>
                      <dd className="mt-1 tabular-nums text-sm font-semibold text-text">
                        {result.metrics.requiredFixHitRate === null
                          ? t.noRequiredFixes
                          : `${formatPercent(result.metrics.requiredFixHitRate)} (${result.metrics.requiredFixHits}/${result.metrics.requiredFixTotal})`}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-line bg-bg/70 p-2.5">
                      <dt className="text-xs text-text-3">{t.metricFalseEdit}</dt>
                      <dd className="mt-1 tabular-nums text-sm font-semibold text-text">
                        {result.metrics.falseEditRate === null
                          ? t.noOriginallyCorrect
                          : `${formatPercent(result.metrics.falseEditRate)} (${result.metrics.falseEditCount}/${result.metrics.originallyCorrectTotal})`}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-line bg-bg/70 p-2.5">
                      <dt className="text-xs text-text-3">{t.metricLocator}</dt>
                      <dd className="mt-1 tabular-nums text-sm font-semibold text-text">
                        {result.metrics.locatorAccuracyRate === null
                          ? t.noLocatorNeeded
                          : `${formatPercent(result.metrics.locatorAccuracyRate)} (${result.metrics.locatorHits}/${result.metrics.locatorTotal})`}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-line bg-bg/70 p-2.5">
                      <dt className="text-xs text-text-3">{t.metricAbstention}</dt>
                      <dd className="mt-1 tabular-nums text-sm font-semibold text-text">
                        {result.metrics.reasonableAbstentionRate === null
                          ? t.noMissingEvidence
                          : `${formatPercent(result.metrics.reasonableAbstentionRate)} (${result.metrics.reasonableAbstentionHits}/${result.metrics.reasonableAbstentionTotal})`}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-line bg-bg/70 p-2.5 sm:col-span-2">
                      <dt className="flex items-center gap-1 text-xs text-text-3">
                        <Clock aria-hidden="true" size={12} />
                        <span>{t.metricElapsed}</span>
                      </dt>
                      <dd className="mt-1 tabular-nums text-sm font-semibold text-text">
                        {t.formatElapsed(result.metrics.elapsedMs)}
                      </dd>
                    </div>
                  </dl>
                </section>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}
