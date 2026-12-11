import "server-only";

export type LearnerClosedBookRecord = Readonly<{
  active: boolean;
  sessionToken: string;
  problemId: string;
  updatedAt: number;
}>;

const TTL_MS = 2 * 60 * 60 * 1000;
const EXPOSED_TTL_MS = 24 * 60 * 60 * 1000;

const activeExamByLearner = new Map<string, LearnerClosedBookRecord>();
const exposedProblemsByLearner = new Map<string, Map<string, number>>();

function pruneStale(now: number) {
  for (const [k, rec] of activeExamByLearner.entries()) {
    if (now - rec.updatedAt > TTL_MS) activeExamByLearner.delete(k);
  }
  for (const [k, probMap] of exposedProblemsByLearner.entries()) {
    for (const [pid, ts] of probMap.entries()) {
      if (now - ts > EXPOSED_TTL_MS) probMap.delete(pid);
    }
    if (probMap.size === 0) exposedProblemsByLearner.delete(k);
  }
}

export function activateLearnerClosedBook(
  learnerKey: string,
  sessionToken: string,
  problemId: string,
  now = Date.now(),
): void {
  pruneStale(now);
  activeExamByLearner.set(learnerKey, {
    active: true,
    sessionToken,
    problemId,
    updatedAt: now,
  });
}

export function releaseLearnerClosedBookOnSolve(
  learnerKey: string,
  solvedProblemId: string,
): void {
  const prev = activeExamByLearner.get(learnerKey);
  if (prev && prev.problemId === solvedProblemId) {
    activeExamByLearner.delete(learnerKey);
  }
}

export function exitLearnerClosedBookUnsolved(
  learnerKey: string,
  options?: { markExposedProblemId?: string; now?: number },
): void {
  const now = options?.now ?? Date.now();
  const prev = activeExamByLearner.get(learnerKey);
  activeExamByLearner.delete(learnerKey);
  if (prev?.problemId) {
    markProblemExposedForLearner(learnerKey, prev.problemId, now);
  }
  if (options?.markExposedProblemId) {
    markProblemExposedForLearner(learnerKey, options.markExposedProblemId, now);
  }
}

export function releaseLearnerClosedBook(
  learnerKey: string,
  options?: { markExposedProblemId?: string; now?: number },
): void {
  exitLearnerClosedBookUnsolved(learnerKey, options);
}

export function getLearnerClosedBookScope(
  learnerKey: string,
  now = Date.now(),
): LearnerClosedBookRecord | null {
  const rec = activeExamByLearner.get(learnerKey);
  if (!rec) return null;
  if (now - rec.updatedAt > TTL_MS) {
    activeExamByLearner.delete(learnerKey);
    return null;
  }
  return rec.active ? rec : null;
}

export function markProblemExposedForLearner(
  learnerKey: string,
  problemId: string,
  now = Date.now(),
): void {
  if (!problemId) return;
  pruneStale(now);
  let probMap = exposedProblemsByLearner.get(learnerKey);
  if (!probMap) {
    probMap = new Map<string, number>();
    exposedProblemsByLearner.set(learnerKey, probMap);
  }
  probMap.set(problemId, now);
}

export function isProblemExposedForLearner(
  learnerKey: string,
  problemId?: string,
  now = Date.now(),
): boolean {
  if (!problemId) return false;
  const probMap = exposedProblemsByLearner.get(learnerKey);
  if (!probMap) return false;
  const ts = probMap.get(problemId);
  if (typeof ts !== "number") return false;
  if (now - ts > EXPOSED_TTL_MS) {
    probMap.delete(problemId);
    return false;
  }
  return true;
}

export function clearLearnerAttemptScopeForTest(): void {
  activeExamByLearner.clear();
  exposedProblemsByLearner.clear();
}
