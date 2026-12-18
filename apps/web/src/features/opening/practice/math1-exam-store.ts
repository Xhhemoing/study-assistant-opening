import type { SelfOptAttemptEvent } from "@aistudy/domain";
import type {
  Math1CurriculumPayload,
  Math1PracticeTarget,
  Math1SprintPersistedState,
  Math1DiagnosticReport,
  Math1LedgerRecord,
  Math1LessonProgress,
  Math1ReviewReply,
  Math1TopicId,
} from "./math1-exam-types";

import { math1PersistedStateSchema } from "./math1-exam-types";
import { MATH1_ATOM_LESSONS } from "./math1/math1-lessons-data";
export type { Math1SprintPersistedState } from "./math1-exam-types";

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

export function isSelfCheckRecord(record?: Math1LedgerRecord): boolean {
  if (!record) return false;
  return record.capability === "self_check_only" || (record.mathCorrect === false && record.outcome !== "retry");
}

export function calculatedHere(record?: Math1LedgerRecord) {
  return !isSelfCheckRecord(record) && record?.mathCorrect === true && !record.usedHint && record.justifyComplete && record.outcome === "hollow";
}

// Verifying the same answer or adding its justification updates the row, but
// cannot turn an earlier calculation into a new attempt after a hint or review.
export function practiceAttemptTime(row: Math1LedgerRecord) {
  return row.attemptStartedAt ?? row.updatedAt;
}

export function practiceLedger(
  ledger: Readonly<Record<string, Math1LedgerRecord>>,
  reviews: Math1ReviewReply["reviews"],
): Record<string, Math1LedgerRecord> {
  const passed = new Map(reviews.map(r => [r.atomId, r.lastPassedAt]));
  const rows: Record<string, Math1LedgerRecord> = {};
  for (const [id, row] of Object.entries(ledger)) {
    const cutoff = passed.get(row.atomId);
    // Keep covered items visible as attempted, never as fresh transfer candidates.
    const completeGuided = row.usedHint && row.mathCorrect && row.justifyComplete && !isSelfCheckRecord(row);
    rows[id] = cutoff !== undefined && practiceAttemptTime(row) <= cutoff && (row.outcome === "retry" || completeGuided)
      ? { ...row, coveredByReview: true } : row;
  }
  return rows;
}

function followedByIndependentWork(record: Math1LedgerRecord, ledger: Readonly<Record<string, Math1LedgerRecord>>) {
  return Object.values(ledger).some(row => row.atomId === record.atomId && row.itemId !== record.itemId &&
    practiceAttemptTime(row) > practiceAttemptTime(record) && calculatedHere(row));
}

export function needsPractice(
  record: Math1LedgerRecord, verified: ReadonlySet<string>, ledger: Readonly<Record<string, Math1LedgerRecord>>,
) {
  if (record.coveredByReview) return false;
  if (record.outcome === "retry") return !verified.has(record.atomId);
  if (record.mathCorrect && record.justifyComplete && record.usedHint && record.outcome === "hollow" &&
      followedByIndependentWork(record, ledger)) return false;
  return !calculatedHere(record) && (!record.justifyComplete || !verified.has(record.atomId));
}

export function recordPractice(
  state: Math1SprintPersistedState,
  record: Math1LedgerRecord,
  answer: string,
): Math1SprintPersistedState {
  const id = record.itemId;
  const draft = state.drafts?.[id];
  const prior = state.ledger[id];
  if (!draft || draft.answer !== answer || (prior && prior.updatedAt > record.updatedAt)) return state;
  // A numerical check and the following justification belong to one attempt.
  const same = prior && draft.verifiedAt === prior.updatedAt;
  // Reviewing a solution after a completed attempt cannot change its evidence.
  if (same && calculatedHere(prior) && record.usedHint) return state;
  const firstResult = prior?.firstResult ?? (record.outcome === "retry" ? "wrong"
    : !record.mathCorrect ? "self_check" : record.usedHint ? "assisted" : "calculated");
  const row: Math1LedgerRecord = {
    ...record, firstResult, submissions: (prior?.submissions ?? 0) + (same ? 0 : 1),
    firstSubmittedAt: prior?.firstSubmittedAt ?? (prior?.firstResult ? prior.updatedAt : record.updatedAt),
    attemptStartedAt: same ? prior.attemptStartedAt ?? prior.updatedAt : record.updatedAt,
    lastError: record.lastError ?? prior?.lastError,
  };
  const event: SelfOptAttemptEvent = {
    itemId: id, atomId: row.atomId, usedHint: row.usedHint, mathCorrect: !!row.mathCorrect,
    justifyComplete: row.justifyComplete, masteryOutcome: row.outcome, timestamp: row.attemptStartedAt!,
  };
  const events = same ? state.attemptEvents.filter(e => e.itemId !== id || e.timestamp !== event.timestamp) : state.attemptEvents;
  return {
    ...state,
    ledger: { ...state.ledger, [id]: row },
    drafts: { ...state.drafts, [id]: { ...draft, verifiedAt: row.updatedAt, updatedAt: Math.max(draft.updatedAt, row.updatedAt) } },
    attemptEvents: [...events, event].slice(-40),
  };
}

function mergeLesson(a: Math1LessonProgress, b: Math1LessonProgress): Math1LessonProgress {
  const current = a.updatedAt > b.updatedAt ? a : b;
  const first = (a.firstAt ?? Infinity) <= (b.firstAt ?? Infinity) ? a : b;
  return {
    ...current, first: first.first, firstAt: first.firstAt, picked: current.picked ?? first.picked,
    furthest: Math.max(a.furthest, b.furthest),
  };
}

// Earlier versions marked a single calculation or checklist as full mastery.
export function restorePracticeHistory(state: Math1SprintPersistedState): Math1SprintPersistedState {
  const firstAnswers = state.firstAnswers ?? (state.diagnosticSubmitted ? state.diagnosticAnswers : {});
  const firstAnswerAt = { ...state.firstAnswerAt };
  for (const id of Object.keys(firstAnswers)) firstAnswerAt[id] ??= state.updatedAt ?? 0;
  const drafts = { ...state.drafts };
  for (const [id, row] of Object.entries(state.ledger)) {
    if (row.usedHint && !drafts[id]?.assisted) {
      drafts[id] = { answer: "", checked: [], updatedAt: row.updatedAt, ...drafts[id], assisted: true };
    }
  }
  return {
    ...state,
    firstAnswers,
    firstAnswerAt,
    drafts,
    ledger: Object.fromEntries(Object.entries(state.ledger).map(([id, row]) => [
      id, row.outcome === "solid" ? { ...row, outcome: "hollow" } : row,
    ])),
    attemptEvents: state.attemptEvents.map(event =>
      event.masteryOutcome === "solid" ? { ...event, masteryOutcome: "hollow" } : event),
  };
}

export function submitDiagnostic(
  state: Math1SprintPersistedState,
  answers: Math1SprintPersistedState["diagnosticAnswers"],
  finishPaper = false,
): Math1SprintPersistedState {
  const submittedAt = Date.now();
  const firstAnswers = { ...answers, ...state.firstAnswers };
  const firstAnswerAt = { ...state.firstAnswerAt };
  for (const id of Object.keys(answers)) firstAnswerAt[id] ??= submittedAt;
  return {
    ...state, diagnosticAnswers: answers, diagnosticSubmitted: true, firstAnswers, firstAnswerAt,
    submittedPaper: state.submittedPaper ?? (finishPaper ? { answers: firstAnswers, submittedAt } : undefined),
  };
}

export function mergeMath1SprintStates(
  local: Math1SprintPersistedState,
  remote: Math1SprintPersistedState,
): Math1SprintPersistedState {
  local = restorePracticeHistory(local);
  remote = restorePracticeHistory(remote);
  const remoteNewer = (remote.updatedAt ?? 0) >= (local.updatedAt ?? 0);
  const primary = remoteNewer ? remote : local;
  const secondary = remoteNewer ? local : remote;

  const firstAnswers = { ...secondary.firstAnswers };
  const firstAnswerAt = { ...secondary.firstAnswerAt };
  for (const [id, answer] of Object.entries(primary.firstAnswers ?? {})) {
    const at = primary.firstAnswerAt![id]!;
    if (firstAnswerAt[id] === undefined || at < firstAnswerAt[id]!) {
      firstAnswers[id] = answer;
      firstAnswerAt[id] = at;
    }
  }
  const drafts = { ...secondary.drafts };
  for (const [id, draft] of Object.entries(primary.drafts ?? {})) {
    const prev = drafts[id];
    drafts[id] = {
      ...(!prev || draft.updatedAt >= prev.updatedAt ? draft : prev),
      assisted: draft.assisted || !!prev?.assisted,
    };
  }

  const lessons = { ...secondary.lessons };
  for (const [id, lesson] of Object.entries(primary.lessons ?? {})) {
    const existing = lessons[id];
    lessons[id] = existing ? mergeLesson(existing, lesson) : lesson;
  }
  const completed = new Set([...secondary.completedLessonIds, ...primary.completedLessonIds]);
  for (const [id, progress] of Object.entries(lessons)) {
    if (!progress.picked) continue;
    if (progress.picked === MATH1_ATOM_LESSONS[id]?.quickCheck.correctKey) completed.add(id);
    else completed.delete(id);
  }
  const eventMap = new Map<string, SelfOptAttemptEvent>();
  for (const ev of [...secondary.attemptEvents, ...primary.attemptEvents]) {
    eventMap.set(`${ev.timestamp}|${ev.itemId}`, ev);
  }
  const mergedEvents = [...eventMap.values()].sort((a, b) => a.timestamp - b.timestamp);
  const mergedLedger = { ...secondary.ledger };
  for (const [id, rec] of Object.entries(primary.ledger)) {
    const other = secondary.ledger[id];
    if (!other) {
      mergedLedger[id] = rec;
      continue;
    }
    // An offline device can recheck an old answer after a different device
    // already made a new attempt. Only compare edits within the same attempt.
    const order = practiceAttemptTime(rec) - practiceAttemptTime(other) || rec.updatedAt - other.updatedAt;
    const [latest, earlier] = order >= 0 ? [rec, other] : [other, rec];
    const first = (latest.firstSubmittedAt ?? latest.updatedAt) < (earlier.firstSubmittedAt ?? earlier.updatedAt)
      ? latest : earlier;
    // Offline devices can share some attempts but each add their own correction.
    const distinct = mergedEvents.filter(event => event.itemId === id).length;
    mergedLedger[id] = {
      ...latest, lastError: latest.lastError ?? earlier.lastError,
      firstResult: first.firstResult ?? latest.firstResult ?? earlier.firstResult,
      firstSubmittedAt: first.firstSubmittedAt ?? latest.firstSubmittedAt ?? earlier.firstSubmittedAt,
      submissions: Math.max(distinct, latest.submissions ?? 0, earlier.submissions ?? 0) || undefined,
    };
  }

  return {
    ...primary,
    version: 1,
    firstAnswers,
    firstAnswerAt,
    submittedPaper: [primary.submittedPaper, secondary.submittedPaper]
      .filter(paper => paper !== undefined).sort((a, b) => a.submittedAt - b.submittedAt)[0],
    drafts,
    ledger: mergedLedger,
    lessons,
    memorizedTheoremIds: [...new Set([...secondary.memorizedTheoremIds, ...primary.memorizedTheoremIds])],
    completedLessonIds: [...completed],
    attemptEvents: mergedEvents.slice(-40),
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
    const parsed = math1PersistedStateSchema.safeParse({ ...fallback, ...JSON.parse(raw) });
    if (!parsed.success) return fallback;
    return restorePracticeHistory(parsed.data);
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

// A guided success still needs a different, independently completed question.
// Ignore proof self-checks and do not let an older success clear a newer hint.
function guidedFollowUp(atomId: string, ledger: Readonly<Record<string, Math1LedgerRecord>>) {
  const rows = Object.values(ledger).filter(r => r.atomId === atomId && !isSelfCheckRecord(r));
  const guided = rows.filter(r => !r.coveredByReview && r.mathCorrect && r.usedHint)
    .sort((a, b) => practiceAttemptTime(b) - practiceAttemptTime(a))[0];
  if (!guided || followedByIndependentWork(guided, ledger)) return;
  return guided;
}

export function practiceForAtom(
  curriculum: Math1CurriculumPayload,
  atomId: string,
  ledger: Readonly<Record<string, Math1LedgerRecord>> = {},
  exposed?: ReadonlySet<string>,
): Math1PracticeTarget | undefined {
  const missed = practiceItems(curriculum)
    .filter(i => i.atomId === atomId && ledger[i.id]?.outcome === "retry" && !ledger[i.id]?.coveredByReview)
    .sort((a, b) => practiceAttemptTime(ledger[b.id]!) - practiceAttemptTime(ledger[a.id]!))[0];
  if (missed) return missed.target;
  const linked = curriculum.atoms.find(a => a.id === atomId)?.linkedSubpartIds;
  const subparts = curriculum.mockProblems.flatMap(problem => problem.subparts
    .filter(s => s.atomId === atomId || linked?.includes(s.id))
    .map(s => ({ ...s, problemId: problem.id })));
  const direct = subparts.filter(s => s.atomId === atomId);
  const candidates = direct.length ? direct : subparts;
  const deterministic = candidates.filter(s => s.verifierKind !== "proof_check");
  const proofOnly = candidates.filter(s => s.verifierKind === "proof_check");
  const variants = curriculum.variantProblems.filter(
    v => v.linkedAtomId === atomId && v.verifierKind !== "proof_check",
  );
  const unfinished = practiceItems(curriculum).find(i => i.atomId === atomId &&
    ledger[i.id]?.mathCorrect && !ledger[i.id]?.justifyComplete);
  if (unfinished) return unfinished.target;
  if (guidedFollowUp(atomId, ledger)) {
    const fresh = ({ id }: { id: string }) => !ledger[id] && !exposed?.has(id);
    const variant = variants.find(fresh);
    if (variant) return { variantId: variant.id };
    const sub = deterministic.find(s => s.atomId === atomId && fresh(s));
    return sub && { problemId: sub.problemId, subpartId: sub.id };
  }
  for (const sub of deterministic) {
    const record = ledger[sub.id];
    if (record?.coveredByReview) continue;
    if (!record?.mathCorrect || !record?.justifyComplete) return { problemId: sub.problemId, subpartId: sub.id };
  }
  const variant = variants.find(v => !ledger[v.id])
    ?? variants.find(v => !ledger[v.id]?.coveredByReview && (!ledger[v.id]?.mathCorrect || !ledger[v.id]?.justifyComplete));
  if (variant) return { variantId: variant.id };
  for (const sub of proofOnly) {
    if (!ledger[sub.id]?.justifyComplete) return { problemId: sub.problemId, subpartId: sub.id };
  }
}

export function practiceItems(curriculum: Math1CurriculumPayload) {
  return [
    ...curriculum.mockProblems.flatMap(p => p.subparts.map(s => ({
      id: s.id, atomId: s.atomId, title: p.titleZh, target: { problemId: p.id, subpartId: s.id },
    }))),
    ...curriculum.variantProblems.map(v => ({
      id: v.id, atomId: v.linkedAtomId, title: v.titleZh, target: { variantId: v.id },
    })),
  ];
}

export function pendingPracticeItems(
  curriculum: Math1CurriculumPayload,
  ledger: Readonly<Record<string, Math1LedgerRecord>>,
  verified: ReadonlySet<string>,
  exposed: ReadonlySet<string>,
) {
  const items = practiceItems(curriculum);
  const pending = new Set<string>();
  for (const item of items) {
    const row = ledger[item.id];
    if (!row || !needsPractice(row, verified, ledger)) continue;
    // Keep actual errors and unfinished justifications editable. For a completed
    // guided answer resume the same transfer problem offered by the diagnosis.
    if (row.usedHint && row.mathCorrect && row.justifyComplete && !isSelfCheckRecord(row)) {
      const next = practiceForAtom(curriculum, item.atomId, ledger, exposed);
      if (next) pending.add("variantId" in next ? next.variantId : next.subpartId);
    } else {
      pending.add(item.id);
    }
  }
  return items.filter(item => pending.has(item.id));
}

export function computeMath1DiagnosticReport(
  curriculum: Math1CurriculumPayload,
  answers: Readonly<Record<string, "a" | "b" | "c" | "d">>,
  ledger: Readonly<Record<string, Math1LedgerRecord>> = {},
  verified?: ReadonlySet<string>,
  exposed?: ReadonlySet<string>,
  firstAnswerAt?: Readonly<Record<string, number>>,
): Math1DiagnosticReport {
  const topicTotals: Record<Math1TopicId, { correct: number; total: number }> = {
    topic1_calc: { correct: 0, total: 0 },
    topic2_lebesgue: { correct: 0, total: 0 },
    topic3_vector: { correct: 0, total: 0 },
  };
  const weakSet = new Set<string>();
  const strongSet = new Set<string>();
  let correctCount = 0;
  let answeredCount = 0;
  let mcqAnswered = 0;
  let mcqCorrect = 0;
  const mistakes = new Map<string, string>();
  const independentAt = new Map<string, number>();
  for (const row of Object.values(ledger)) {
    if (calculatedHere(row)) {
      independentAt.set(row.atomId, Math.max(independentAt.get(row.atomId) ?? 0, practiceAttemptTime(row)));
    }
  }

  for (const q of curriculum.diagnosticQuestions) {
    const picked = answers[q.id];
    if (!picked) continue;
    answeredCount += 1;
    if (q.official) {
      mcqAnswered += 1;
      if (picked === q.correctOption) mcqCorrect += 1;
    }
    topicTotals[q.topicId].total += 1;
    if (picked === q.correctOption) {
      correctCount += 1;
      topicTotals[q.topicId].correct += 1;
      strongSet.add(q.atomId);
    } else {
      // Keep the original score. Later independent written work can settle a
      // diagnostic miss, but cannot award a delayed pass or clear other errors.
      const missedAt = firstAnswerAt?.[q.id];
      if (missedAt && (independentAt.get(q.atomId) ?? 0) > missedAt) continue;
      weakSet.add(q.atomId);
      if (!mistakes.has(q.atomId)) mistakes.set(q.atomId, q.id);
    }
  }
  for (const row of Object.values(ledger)) {
    if (row.outcome === "retry" && !row.coveredByReview) {
      weakSet.add(row.atomId);
      mistakes.set(row.atomId, row.itemId);
    }
  }
  for (const id of verified ?? []) weakSet.delete(id);
  for (const w of weakSet) strongSet.delete(w);
  const guided = new Map<string, Math1LedgerRecord>();
  for (const atom of curriculum.atoms) {
    const row = guidedFollowUp(atom.id, ledger);
    if (row && !verified?.has(atom.id)) {
      guided.set(atom.id, row);
      strongSet.delete(atom.id);
    }
  }

  const testedAtomIds = new Set<string>(verified ?? []);
  for (const q of curriculum.diagnosticQuestions) {
    if (answers[q.id]) testedAtomIds.add(q.atomId);
  }
  for (const row of Object.values(ledger)) {
    if (!isSelfCheckRecord(row)) testedAtomIds.add(row.atomId);
  }
  const untestedAtomIds = curriculum.atoms
    .filter((a) => !testedAtomIds.has(a.id))
    .map((a) => a.id);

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

  const pending = curriculum.atoms.filter(a => weakSet.has(a.id) || guided.has(a.id))
    .sort((a, b) => weightRank[b.examWeight] - weightRank[a.examWeight]);
  const sprintPlan: Math1DiagnosticReport["sprintPlan"][number][] = [];
  for (const atom of pending) {
    const assisted = guided.get(atom.id);
    const target = practiceForAtom(curriculum, atom.id, ledger, exposed);
    if (!target && !assisted && practiceForAtom(curriculum, atom.id)) continue;
    const itemId = target && ("variantId" in target ? target.variantId : target.subpartId);
    const retry = itemId && ledger[itemId]?.outcome === "retry";
    const reason = retry ? itemId + " 待订正"
      : itemId && ledger[itemId]?.mathCorrect && !ledger[itemId]?.justifyComplete ? itemId + " 算对了，补全理由自检"
      : !assisted ? mistakes.get(atom.id) + " 首答有误"
      : !target ? assisted.itemId + " 借助提示算对，去「学习记录与复测」换题验证"
      : assisted.itemId + " 借助提示算对，换一道题独立试试";
    sprintPlan.push({
      priority: sprintPlan.length + 1,
      atomId: atom.id,
      titleZh: atom.titleZh,
      reasonZh: `${reason} · ${atom.examPointsHint}`,
      target,
    });
  }

  return {
    totalQuestions: curriculum.diagnosticQuestions.length,
    correctCount,
    answeredCount,
    mcqAnswered,
    mcqCorrect,
    extraCorrect: correctCount - mcqCorrect,
    estimatedMcqScore: mcqCorrect,
    topicBreakdown,
    weakAtomIds: [...weakSet],
    strongAtomIds: [...strongSet],
    untestedAtomIds,
    sprintPlan,
  };
}

export function resolveAtomMastery(
  atomId: string,
  ledger: Readonly<Record<string, Math1LedgerRecord>>,
  weakAtomIds: ReadonlySet<string>,
  strongAtomIds: ReadonlySet<string>,
  verified?: ReadonlySet<string>,
): "solid" | "hollow" | "weak" | "unseen" {
  if (verified?.has(atomId)) return "solid";
  const entries = Object.values(ledger).filter((r) => r.atomId === atomId && !isSelfCheckRecord(r));
  if (entries.some((e) => e.outcome === "retry" && !e.coveredByReview)) return "weak";
  if (entries.length > 0) return "hollow";
  if (weakAtomIds.has(atomId)) return "weak";
  if (strongAtomIds.has(atomId)) return "hollow";
  return "unseen";
}
