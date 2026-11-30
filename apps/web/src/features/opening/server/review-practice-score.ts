import "server-only";
import { openingRedisEndpoint } from "@aistudy/database";
import { Redis } from "ioredis";
import type {
  ReviewBilingualText,
  ReviewClaimAction,
  ReviewClaimVerdict,
  ReviewPracticeCaseKind,
  ReviewPracticeServerCase,
  ReviewPracticeServerClaim,
  ReviewPracticeServerSource,
  ReviewPracticeStage,
} from "./review-practice-cases";

export const MAX_REVIEW_ELAPSED_MS = 3_600_000;

export type ReviewClaimSubmission = {
  claimId: string;
  verdict: ReviewClaimVerdict;
  action: ReviewClaimAction;
  selectedSourceIds: string[];
};

export type ReviewPracticeSubmissionInput = {
  caseId: string;
  elapsedMs: number;
  decisions: ReviewClaimSubmission[];
};

export type HomologousSourceGroup = {
  originKey: string;
  sourceIds: string[];
};

export type SourceDeduplicationSummary = {
  selectedCount: number;
  independentOriginCount: number;
  homologousGroups: HomologousSourceGroup[];
};

export type ReviewClaimIssueCode =
  | "permission_revoked"
  | "permission_excluded"
  | "version_stale"
  | "unknown_source"
  | "missing_locator"
  | "wrong_locator"
  | "homologous_paraphrase";

export type ReviewClaimIssue = {
  code: ReviewClaimIssueCode;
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
  /** null when the claim does not require a readable latest locator and no invalid/disallowed source was cited. */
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

export type ReviewPracticeEvaluationResult = {
  caseId: string;
  stage: ReviewPracticeStage;
  caseKind: ReviewPracticeCaseKind;
  evaluatedAt: string;
  metrics: ReviewPracticeMetrics;
  claims: ReviewClaimEvaluation[];
};

function roundRate(hits: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((hits / total) * 10_000) / 10_000;
}

export function clampReviewElapsedMs(rawElapsedMs: number): number {
  if (!Number.isFinite(rawElapsedMs) || rawElapsedMs <= 0) return 0;
  return Math.min(MAX_REVIEW_ELAPSED_MS, Math.round(rawElapsedMs));
}

function isReadableLatestSource(
  source: Partial<
    Pick<
      ReviewPracticeServerSource,
      "permission" | "versionState" | "version" | "latestReadableVersion"
    >
  >,
): boolean {
  if (source.permission !== undefined && source.permission !== "readable") {
    return false;
  }
  if (source.versionState !== undefined && source.versionState !== "latest") {
    return false;
  }
  if (
    source.latestReadableVersion !== undefined
    && source.latestReadableVersion !== null
    && source.version !== undefined
    && source.version !== source.latestReadableVersion
  ) {
    return false;
  }
  return true;
}

export function deduplicateIndependentSources(
  sources: readonly (Pick<ReviewPracticeServerSource, "sourceId" | "originKey"> &
    Partial<
      Pick<
        ReviewPracticeServerSource,
        "permission" | "versionState" | "version" | "latestReadableVersion"
      >
    >)[],
): SourceDeduplicationSummary {
  const byOrigin = new Map<string, string[]>();
  const seenIds = new Set<string>();
  let selectedCount = 0;

  for (const source of sources) {
    if (seenIds.has(source.sourceId)) continue;
    seenIds.add(source.sourceId);
    if (!isReadableLatestSource(source)) continue;
    selectedCount += 1;
    const bucket = byOrigin.get(source.originKey);
    if (bucket) {
      bucket.push(source.sourceId);
    } else {
      byOrigin.set(source.originKey, [source.sourceId]);
    }
  }

  const homologousGroups: HomologousSourceGroup[] = [];
  for (const [originKey, sourceIds] of byOrigin.entries()) {
    if (sourceIds.length > 1) {
      homologousGroups.push({ originKey, sourceIds });
    }
  }

  return {
    selectedCount,
    independentOriginCount: byOrigin.size,
    homologousGroups,
  };
}

function evaluateSingleClaim(
  claim: ReviewPracticeServerClaim,
  decision: ReviewClaimSubmission | undefined,
  sourceMap: ReadonlyMap<string, ReviewPracticeServerSource>,
): ReviewClaimEvaluation {
  const dedupedIds = decision
    ? Array.from(new Set(decision.selectedSourceIds))
    : [];

  const unknownSourceIds: string[] = [];
  const resolvedSources: ReviewPracticeServerSource[] = [];
  for (const sourceId of dedupedIds) {
    const found = sourceMap.get(sourceId);
    if (found) {
      resolvedSources.push(found);
    } else {
      unknownSourceIds.push(sourceId);
    }
  }

  const issues: ReviewClaimIssue[] = [];

  if (unknownSourceIds.length > 0) {
    issues.push({
      code: "unknown_source",
      sourceIds: unknownSourceIds,
      message: {
        zh: "所选资料不在本篇练习附带材料中。",
        en: "Selected source is not part of this practice draft's attachments.",
      },
    });
  }

  // 1. Check permission first.
  const revokedSources = resolvedSources.filter((source) => source.permission === "revoked");
  if (revokedSources.length > 0) {
    issues.push({
      code: "permission_revoked",
      sourceIds: revokedSources.map((source) => source.sourceId),
      message: {
        zh: "所选附件权限已撤回，不能作为有效出处依据。",
        en: "Selected attachment has revoked access and cannot serve as valid evidence.",
      },
    });
  }

  const excludedSources = resolvedSources.filter((source) => source.permission === "excluded");
  if (excludedSources.length > 0) {
    issues.push({
      code: "permission_excluded",
      sourceIds: excludedSources.map((source) => source.sourceId),
      message: {
        zh: "所选附件已被排除引用，不能作为有效出处依据。",
        en: "Selected attachment is excluded from citation and cannot serve as valid evidence.",
      },
    });
  }

  // 2. Check version currency second (only for readable sources or stale versions).
  const staleSources = resolvedSources.filter(
    (source) =>
      source.versionState === "stale"
      || (source.latestReadableVersion !== null && source.version !== source.latestReadableVersion),
  );
  if (staleSources.length > 0) {
    const latestHint = staleSources
      .map((source) =>
        source.latestReadableVersion
          ? `${source.version} → ${source.latestReadableVersion}`
          : source.version,
      )
      .join(", ");
    issues.push({
      code: "version_stale",
      sourceIds: staleSources.map((source) => source.sourceId),
      message: {
        zh: `所选资料为过期旧版（${latestHint}），不能替代最新可读版本。`,
        en: `Selected source is stale (${latestHint}) and cannot replace the latest readable version.`,
      },
    });
  }

  // 3. Check homologous paraphrases and independent origins across valid readable latest sources only.
  const validReadableLatest = resolvedSources.filter((source) => isReadableLatestSource(source));
  const dedup = deduplicateIndependentSources(validReadableLatest);
  const homologousParaphraseDetected = dedup.homologousGroups.length > 0;
  if (homologousParaphraseDetected) {
    const collapsedIds = dedup.homologousGroups.flatMap((group) => group.sourceIds);
    issues.push({
      code: "homologous_paraphrase",
      sourceIds: collapsedIds,
      message: {
        zh: `同源转述仅计 1 份独立证据（当前勾选 ${dedup.selectedCount} 处，去重后独立来源 ${dedup.independentOriginCount} 份）。`,
        en: `Paraphrases from the same origin count as only 1 independent source (${dedup.selectedCount} selected, ${dedup.independentOriginCount} independent origin).`,
      },
    });
  }

  // 4. Check locator accuracy and reject invalid/disallowed citations even when no locator is required.
  const acceptableSet = new Set(claim.acceptableSourceIds);
  const wrongValidSources = validReadableLatest.filter(
    (source) => !acceptableSet.has(source.sourceId),
  );
  const matchedAcceptableSources = validReadableLatest.filter((source) =>
    acceptableSet.has(source.sourceId),
  );
  const matchedIndependentOrigins = new Set(
    matchedAcceptableSources.map((source) => source.originKey),
  ).size;
  const hasInvalidSourceIssue =
    unknownSourceIds.length > 0
    || revokedSources.length > 0
    || excludedSources.length > 0
    || staleSources.length > 0;

  let locatorMatched: boolean | null = null;
  if (claim.requiresLocator) {
    const minOrigins = claim.minIndependentOrigins ?? 1;

    if (dedupedIds.length === 0) {
      issues.push({
        code: "missing_locator",
        sourceIds: [],
        message: {
          zh: "尚未勾选支撑该判断的可读原文位置。",
          en: "No readable source locator was selected to support this judgment.",
        },
      });
    } else if (wrongValidSources.length > 0) {
      issues.push({
        code: "wrong_locator",
        sourceIds: wrongValidSources.map((source) => source.sourceId),
        message: {
          zh: "所选资料与本条断言的正确原文位置不匹配。",
          en: "Selected source does not match the accurate locator for this claim.",
        },
      });
    }

    const hasBlockingIssue = hasInvalidSourceIssue || wrongValidSources.length > 0;
    locatorMatched =
      !hasBlockingIssue
      && matchedAcceptableSources.length > 0
      && matchedIndependentOrigins >= minOrigins;
  } else {
    if (wrongValidSources.length > 0) {
      issues.push({
        code: "wrong_locator",
        sourceIds: wrongValidSources.map((source) => source.sourceId),
        message: {
          zh: "本条断言缺乏有效原文依据，不应将无关资料勾选为支撑出处。",
          en: "This claim lacks valid supporting evidence; do not cite unrelated sources as supporting locators.",
        },
      });
    }
    if (hasInvalidSourceIssue || wrongValidSources.length > 0) {
      locatorMatched = false;
    }
  }

  const submittedVerdict = decision?.verdict ?? null;
  const submittedAction = decision?.action ?? null;
  const verdictMatched = submittedVerdict === claim.expectedVerdict;
  const actionMatched =
    submittedAction !== null && claim.expectedActions.includes(submittedAction);

  return {
    claimId: claim.claimId,
    submittedVerdict,
    submittedAction,
    selectedSourceIds: dedupedIds,
    expectedVerdict: claim.expectedVerdict,
    expectedActions: claim.expectedActions,
    acceptableSourceIds: claim.acceptableSourceIds,
    verdictMatched,
    actionMatched,
    locatorMatched,
    independentOriginCount: matchedIndependentOrigins,
    homologousParaphraseDetected,
    issues,
    explanation: claim.explanation,
  };
}

export function evaluateReviewPracticeSubmission(
  serverCase: ReviewPracticeServerCase,
  submission: ReviewPracticeSubmissionInput,
  now: Date = new Date(),
): ReviewPracticeEvaluationResult {
  const sourceMap = new Map(serverCase.sources.map((source) => [source.sourceId, source]));
  const decisionMap = new Map(submission.decisions.map((decision) => [decision.claimId, decision]));

  const claimResults = serverCase.claims.map((claim) =>
    evaluateSingleClaim(claim, decisionMap.get(claim.claimId), sourceMap),
  );

  let requiredFixTotal = 0;
  let requiredFixHits = 0;
  let originallyCorrectTotal = 0;
  let falseEditCount = 0;
  let locatorTotal = 0;
  let locatorHits = 0;
  let reasonableAbstentionTotal = 0;
  let reasonableAbstentionHits = 0;

  for (let index = 0; index < serverCase.claims.length; index += 1) {
    const claim = serverCase.claims[index]!;
    const result = claimResults[index]!;

    if (claim.expectedVerdict === "contradicted") {
      requiredFixTotal += 1;
      if (result.submittedVerdict === "contradicted" && result.submittedAction === "revise") {
        requiredFixHits += 1;
      }
    }

    if (claim.expectedVerdict === "supported") {
      originallyCorrectTotal += 1;
      if (result.submittedAction === "revise" || result.submittedAction === "abstain") {
        falseEditCount += 1;
      }
    }

    if (claim.requiresLocator) {
      locatorTotal += 1;
      if (result.locatorMatched === true) {
        locatorHits += 1;
      }
    }

    if (claim.expectedVerdict === "insufficient") {
      reasonableAbstentionTotal += 1;
      if (
        result.submittedVerdict === "insufficient"
        && result.submittedAction === "abstain"
        && result.locatorMatched !== false
      ) {
        reasonableAbstentionHits += 1;
      }
    }
  }

  return {
    caseId: serverCase.caseId,
    stage: serverCase.stage,
    caseKind: serverCase.caseKind,
    evaluatedAt: now.toISOString(),
    metrics: {
      requiredFixHitRate: roundRate(requiredFixHits, requiredFixTotal),
      requiredFixHits,
      requiredFixTotal,
      falseEditRate: roundRate(falseEditCount, originallyCorrectTotal),
      falseEditCount,
      originallyCorrectTotal,
      locatorAccuracyRate: roundRate(locatorHits, locatorTotal),
      locatorHits,
      locatorTotal,
      reasonableAbstentionRate: roundRate(reasonableAbstentionHits, reasonableAbstentionTotal),
      reasonableAbstentionHits,
      reasonableAbstentionTotal,
      elapsedMs: clampReviewElapsedMs(submission.elapsedMs),
    },
    claims: claimResults,
  };
}

export const REVIEW_PRACTICE_GATE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const REVIEW_PRACTICE_GATE_KEY_PREFIX = "opening:review-practice:first-core:v1";
const MAX_FALLBACK_GATE_SCOPES = 10_000;

export type ReviewPracticeGateScope = {
  workspaceId: string;
  ownerUserId: string;
};

export type ReviewPracticeGateRedisClient = {
  get: (key: string) => Promise<string | null>;
  eval: (script: string, numkeys: number, ...args: Array<string | number>) => Promise<unknown>;
};

export class ReviewPracticeGateUnavailableError extends Error {
  constructor(message = "Review practice followup gate store is temporarily unavailable.") {
    super(message);
    this.name = "ReviewPracticeGateUnavailableError";
  }
}

export type ReviewPracticeGateStore = {
  readSharedFirstCoreMs: (
    scope: ReviewPracticeGateScope,
    cookieFirstCoreMs: number | null,
  ) => Promise<number | null>;
  recordSharedFirstCoreMs: (
    scope: ReviewPracticeGateScope,
    candidateMs: number,
  ) => Promise<number>;
};

const ATOMIC_MIN_FIRST_CORE_LUA = `
local cur = tonumber(redis.call('GET', KEYS[1]))
local arg = tonumber(ARGV[1])
local best = cur
if arg and (not best or arg < best) then best = arg end
if best then
  redis.call('SET', KEYS[1], tostring(best), 'PX', tonumber(ARGV[2]))
  return tostring(best)
end
return false
`;

function parseStoredTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === false) return null;
  const text =
    typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function reviewPracticeGateKey(scope: ReviewPracticeGateScope): string {
  return `${REVIEW_PRACTICE_GATE_KEY_PREFIX}:${scope.workspaceId}:${scope.ownerUserId}`;
}

let sharedGateRedisClient: Redis | null = null;
let testGateRedisClient: ReviewPracticeGateRedisClient | null | undefined;
const localGateFallbackByScope = new Map<string, number>();

export function setReviewPracticeGateRedisForTests(
  client: ReviewPracticeGateRedisClient | null,
): void {
  testGateRedisClient = client === null ? undefined : client;
  localGateFallbackByScope.clear();
}

export function clearReviewPracticeGateFallbackForTests(): void {
  localGateFallbackByScope.clear();
}

function recordLocalGateFallback(key: string, candidateMs: number): number {
  const existing = localGateFallbackByScope.get(key);
  const best = existing !== undefined ? Math.min(existing, candidateMs) : candidateMs;
  if (existing !== undefined) {
    localGateFallbackByScope.delete(key);
  }
  localGateFallbackByScope.set(key, best);
  while (localGateFallbackByScope.size > MAX_FALLBACK_GATE_SCOPES) {
    const oldestKey = localGateFallbackByScope.keys().next().value;
    if (oldestKey === undefined) break;
    localGateFallbackByScope.delete(oldestKey);
  }
  return best;
}

function resolveGateRedisClient(): ReviewPracticeGateRedisClient | null {
  if (testGateRedisClient !== undefined) {
    return testGateRedisClient;
  }
  const rawRedisUrl = process.env.REDIS_URL?.trim();
  if (!rawRedisUrl) {
    if (process.env.NODE_ENV === "production") {
      throw new ReviewPracticeGateUnavailableError(
        "REDIS_URL is required in production for cross-process review practice gating.",
      );
    }
    return null;
  }
  if (!sharedGateRedisClient) {
    sharedGateRedisClient = new Redis(openingRedisEndpoint(rawRedisUrl).url, {
      connectTimeout: 2000,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    sharedGateRedisClient.on("error", () => undefined);
  }
  return sharedGateRedisClient;
}

export function createReviewPracticeGateStore(
  redisClientOverride?: ReviewPracticeGateRedisClient | null,
): ReviewPracticeGateStore {
  const resolveClient = (): ReviewPracticeGateRedisClient | null =>
    redisClientOverride !== undefined ? redisClientOverride : resolveGateRedisClient();

  return {
    async readSharedFirstCoreMs(scope, cookieFirstCoreMs) {
      const key = reviewPracticeGateKey(scope);
      const client = resolveClient();
      if (!client) {
        if (cookieFirstCoreMs !== null) {
          return recordLocalGateFallback(key, cookieFirstCoreMs);
        }
        return localGateFallbackByScope.get(key) ?? null;
      }
      try {
        if (cookieFirstCoreMs !== null) {
          const result = await client.eval(
            ATOMIC_MIN_FIRST_CORE_LUA,
            1,
            key,
            String(cookieFirstCoreMs),
            String(REVIEW_PRACTICE_GATE_TTL_MS),
          );
          return parseStoredTimestampMs(result);
        }
        const stored = await client.get(key);
        return parseStoredTimestampMs(stored);
      } catch (error) {
        if (error instanceof ReviewPracticeGateUnavailableError) throw error;
        throw new ReviewPracticeGateUnavailableError(
          error instanceof Error ? error.message : "Failed to read shared review practice gate.",
        );
      }
    },

    async recordSharedFirstCoreMs(scope, candidateMs) {
      const key = reviewPracticeGateKey(scope);
      const client = resolveClient();
      if (!client) {
        return recordLocalGateFallback(key, candidateMs);
      }
      try {
        const result = await client.eval(
          ATOMIC_MIN_FIRST_CORE_LUA,
          1,
          key,
          String(candidateMs),
          String(REVIEW_PRACTICE_GATE_TTL_MS),
        );
        const parsed = parseStoredTimestampMs(result);
        if (parsed === null) {
          throw new ReviewPracticeGateUnavailableError(
            "Shared review practice gate returned an invalid timestamp.",
          );
        }
        return parsed;
      } catch (error) {
        if (error instanceof ReviewPracticeGateUnavailableError) throw error;
        throw new ReviewPracticeGateUnavailableError(
          error instanceof Error ? error.message : "Failed to write shared review practice gate.",
        );
      }
    },
  };
}

const defaultReviewPracticeGateStore = createReviewPracticeGateStore();

export function readSharedFirstCoreMs(
  scope: ReviewPracticeGateScope,
  cookieFirstCoreMs: number | null,
): Promise<number | null> {
  return defaultReviewPracticeGateStore.readSharedFirstCoreMs(scope, cookieFirstCoreMs);
}

export function recordSharedFirstCoreMs(
  scope: ReviewPracticeGateScope,
  candidateMs: number,
): Promise<number> {
  return defaultReviewPracticeGateStore.recordSharedFirstCoreMs(scope, candidateMs);
}
