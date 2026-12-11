import type { SelfOptAttemptEvent } from "@aistudy/domain";
import type {
  Math1CurriculumPayload,
  Math1DiagnosticReport,
  Math1LedgerRecord,
  Math1TopicId,
} from "./math1-exam-types";

export type Math1SprintPersistedState = {
  version: 1;
  diagnosticAnswers: Record<string, "a" | "b" | "c" | "d">;
  diagnosticSubmitted: boolean;
  ledger: Record<string, Math1LedgerRecord>;
  activeTab: "diagnostic" | "knowledge" | "learn" | "practice" | "theorems";
  activeAtomId: string;
  activeProblemId: string;
  memorizedTheoremIds: string[];
  completedLessonIds: string[];
  attemptEvents: SelfOptAttemptEvent[];
  theoremPeekCount: number;
  pinTheoremDrawer: boolean;
  disabledOptRules: string[];
  updatedAt?: number;
};

const STORAGE_KEY = "aistudy.math1.final.sprint.v1";
const SYNC_CODE_STORAGE_KEY = "aistudy.math1.final.sync_code.v1";
const CLIENT_SYNC_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{5,47}$/;

export function normalizeMath1SyncCode(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return CLIENT_SYNC_CODE_RE.test(trimmed) ? trimmed : null;
}

export function generateMath1SyncCode(): string {
  const alphabet = "23456789abcdefghjkmnpqrstuvwxyz";
  const bytes = new Uint8Array(10);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return `m1-${chars.slice(0, 5).join("")}-${chars.slice(5, 10).join("")}`;
}

export function loadMath1SyncCode(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeMath1SyncCode(window.localStorage.getItem(SYNC_CODE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveMath1SyncCode(code: string | null): void {
  if (typeof window === "undefined") return;
  try {
    const normalized = normalizeMath1SyncCode(code);
    if (!normalized) {
      window.localStorage.removeItem(SYNC_CODE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SYNC_CODE_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage quota issues in private browsing
  }
}

const OUTCOME_RANK: Record<Math1LedgerRecord["outcome"], number> = {
  retry: 1,
  hollow: 2,
  solid: 3,
};

export function mergeMath1SprintStates(
  local: Math1SprintPersistedState,
  remote: Math1SprintPersistedState,
): Math1SprintPersistedState {
  const remoteNewer = (remote.updatedAt ?? 0) >= (local.updatedAt ?? 0);
  const primary = remoteNewer ? remote : local;
  const secondary = remoteNewer ? local : remote;

  const mergedLedger: Record<string, Math1LedgerRecord> = { ...secondary.ledger };
  for (const [id, rec] of Object.entries(primary.ledger)) {
    const prev = mergedLedger[id];
    if (!prev) {
      mergedLedger[id] = rec;
      continue;
    }
    const best = OUTCOME_RANK[rec.outcome] >= OUTCOME_RANK[prev.outcome] ? rec : prev;
    mergedLedger[id] = {
      ...best,
      updatedAt: Math.max(rec.updatedAt, prev.updatedAt),
    };
  }

  const eventMap = new Map<string, SelfOptAttemptEvent>();
  for (const ev of [...secondary.attemptEvents, ...primary.attemptEvents]) {
    eventMap.set(`${ev.timestamp}|${ev.itemId}|${ev.masteryOutcome}`, ev);
  }
  const mergedEvents = [...eventMap.values()]
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-40);

  return {
    ...primary,
    version: 1,
    diagnosticAnswers: { ...secondary.diagnosticAnswers, ...primary.diagnosticAnswers },
    diagnosticSubmitted: primary.diagnosticSubmitted || secondary.diagnosticSubmitted,
    ledger: mergedLedger,
    memorizedTheoremIds: [...new Set([...secondary.memorizedTheoremIds, ...primary.memorizedTheoremIds])],
    completedLessonIds: [...new Set([...secondary.completedLessonIds, ...primary.completedLessonIds])],
    attemptEvents: mergedEvents,
    theoremPeekCount: Math.max(local.theoremPeekCount, remote.theoremPeekCount),
    disabledOptRules: [...new Set([...secondary.disabledOptRules, ...primary.disabledOptRules])],
    updatedAt: Math.max(local.updatedAt ?? 0, remote.updatedAt ?? 0) || Date.now(),
  };
}

export function createInitialMath1SprintState(
  defaultAtomId = "atom-u7-gradient",
  defaultProblemId = "p1",
): Math1SprintPersistedState {
  return {
    version: 1,
    diagnosticAnswers: {},
    diagnosticSubmitted: false,
    ledger: {},
    activeTab: "diagnostic",
    activeAtomId: defaultAtomId,
    activeProblemId: defaultProblemId,
    memorizedTheoremIds: [],
    completedLessonIds: [],
    attemptEvents: [],
    theoremPeekCount: 0,
    pinTheoremDrawer: false,
    disabledOptRules: [],
  };
}

export function loadMath1SprintState(
  defaultAtomId = "atom-u7-gradient",
  defaultProblemId = "p1",
): Math1SprintPersistedState {
  const fallback = createInitialMath1SprintState(defaultAtomId, defaultProblemId);
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Math1SprintPersistedState>;
    if (parsed.version !== 1) return fallback;
    return {
      ...fallback,
      ...parsed,
      diagnosticAnswers:
        parsed.diagnosticAnswers && typeof parsed.diagnosticAnswers === "object"
          ? parsed.diagnosticAnswers
          : {},
      ledger: parsed.ledger && typeof parsed.ledger === "object" ? parsed.ledger : {},
      memorizedTheoremIds: Array.isArray(parsed.memorizedTheoremIds)
        ? parsed.memorizedTheoremIds
        : [],
      completedLessonIds: Array.isArray(parsed.completedLessonIds)
        ? parsed.completedLessonIds
        : [],
      attemptEvents: Array.isArray(parsed.attemptEvents) ? parsed.attemptEvents.slice(-40) : [],
      theoremPeekCount: typeof parsed.theoremPeekCount === "number" ? parsed.theoremPeekCount : 0,
      pinTheoremDrawer: Boolean(parsed.pinTheoremDrawer),
      disabledOptRules: Array.isArray(parsed.disabledOptRules) ? parsed.disabledOptRules : [],
    };
  } catch {
    return fallback;
  }
}

export function saveMath1SprintState(state: Math1SprintPersistedState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues in private browsing
  }
}

export function computeMath1DiagnosticReport(
  curriculum: Math1CurriculumPayload,
  answers: Readonly<Record<string, "a" | "b" | "c" | "d">>,
): Math1DiagnosticReport {
  const topicTotals: Record<Math1TopicId, { correct: number; total: number }> = {
    topic1_calc: { correct: 0, total: 0 },
    topic2_lebesgue: { correct: 0, total: 0 },
    topic3_vector: { correct: 0, total: 0 },
  };
  const weakSet = new Set<string>();
  const strongSet = new Set<string>();
  let correctCount = 0;

  for (const q of curriculum.diagnosticQuestions) {
    topicTotals[q.topicId].total += 1;
    const picked = answers[q.id];
    if (picked === q.correctOption) {
      correctCount += 1;
      topicTotals[q.topicId].correct += 1;
      strongSet.add(q.atomId);
    } else {
      weakSet.add(q.atomId);
    }
  }
  for (const w of weakSet) strongSet.delete(w);

  const topicBreakdown = curriculum.topics.map((t) => {
    const stats = topicTotals[t.id];
    return {
      topicId: t.id,
      titleZh: t.titleZh,
      correct: stats.correct,
      total: stats.total,
      accuracyPct: stats.total > 0 ? Math.round((stats.correct / stats.total) * 100) : 0,
    };
  });

  const weightRank: Record<"critical" | "high" | "core", number> = {
    critical: 3,
    high: 2,
    core: 1,
  };

  const weakAtoms = curriculum.atoms
    .filter((a) => weakSet.has(a.id))
    .sort((a, b) => weightRank[b.examWeight] - weightRank[a.examWeight]);

  const sprintPlan = weakAtoms.slice(0, 6).map((atom, idx) => ({
    priority: idx + 1,
    atomId: atom.id,
    titleZh: atom.titleZh,
    reasonZh: `${atom.examPointsHint} · 诊断发现盲区，优先攻破最提分`,
    recommendedProblemId: atom.linkedProblemIds[0] ?? "p1",
  }));

  const estimatedMcqScore =
    curriculum.diagnosticQuestions.length > 0
      ? Number(((correctCount / curriculum.diagnosticQuestions.length) * 10).toFixed(1))
      : 0;

  return {
    totalQuestions: curriculum.diagnosticQuestions.length,
    correctCount,
    estimatedMcqScore,
    topicBreakdown,
    weakAtomIds: [...weakSet],
    strongAtomIds: [...strongSet],
    sprintPlan,
  };
}

export function resolveAtomMastery(
  atomId: string,
  ledger: Readonly<Record<string, Math1LedgerRecord>>,
  weakAtomIds: ReadonlySet<string>,
  strongAtomIds: ReadonlySet<string>,
): "solid" | "hollow" | "weak" | "unseen" {
  const entries = Object.values(ledger).filter((r) => r.atomId === atomId);
  if (entries.some((e) => e.outcome === "solid")) return "solid";
  if (entries.some((e) => e.outcome === "hollow")) return "hollow";
  if (weakAtomIds.has(atomId)) return "weak";
  if (strongAtomIds.has(atomId)) return "hollow";
  return "unseen";
}
