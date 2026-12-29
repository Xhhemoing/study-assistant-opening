import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { VariantFamily } from "@aistudy/domain";
import { CS408_PAGES_ALL, LF1_ALL_PARAMS, LF2_ALL_PROBLEMS, LF3_ALL_PROBLEMS } from "./lf1-generator";
import { ASSIST_LOCK_TTL_MS, normalizeLearnerKey } from "./workbench-identity";
export { normalizeLearnerKey } from "./workbench-identity";
import type { MasteryMark, WorkbenchSubject } from "./workbench-contract";
import { tryResolveMath1TutorContext } from "./math1-cloud-service";
import { verifyWorkbenchState } from "./workbench-session-token";

const RETEST_DELAY_MS = 48 * 60 * 60 * 1000;
const PACK_VERSION = "kaoyan-v13.284";
type LedgerSubject = WorkbenchSubject | "math1_sprint";

export type LedgerAttemptInput = Readonly<{
  learnerKey: string;
  idempotencyKey: string;
  problemId: string;
  subject: LedgerSubject;
  verifiedByRules: boolean;
  firstWrongStep: number | null;
  assisted: boolean;
  mark: MasteryMark | null;
  photoHash?: string;
  nowMs?: number;
}>;

export type LedgerMasteryRecord = Readonly<{
  subject: LedgerSubject;
  lastPassedAt?: number;
  review?: { openId?: string; transfer?: boolean; round: number; warmupId?: string; warmupPassed?: boolean };
  mark: MasteryMark;
  updatedAt: number;
  retestDueAt: number | null;
}>;

export type LedgerDueRetestItem = Readonly<{
  problemId: string;
  subject: LedgerSubject;
  dueAt: number;
  firstWrongStep: number | null;
}>;

function summarizeMark(
  previous: LedgerMasteryRecord | undefined, subject: LedgerSubject, mark: MasteryMark,
  updatedAt: number, dueAt: number | null, attemptId: string, idempotencyKey: string,
): LedgerMasteryRecord {
  if (subject === "math1_sprint") {
    const opened = idempotencyKey.startsWith("open:");
    const round = (previous?.review?.round ?? 0) + Number(opened);
    const review = opened
      ? { round, openId: attemptId, transfer: idempotencyKey.startsWith("open:transfer:") }
      : { round, warmupId: attemptId };
    // Rescheduling invalidates current mastery but keeps the last delayed pass.
    const lastPassedAt = mark === "●" ? updatedAt : previous?.lastPassedAt;
    return { subject, mark, updatedAt, retestDueAt: dueAt, review, lastPassedAt };
  }
  const promoted = previous?.mark === "●" ? previous.mark : mark;
  return { subject, mark: promoted, updatedAt, retestDueAt: promoted === "●" ? null : dueAt };
}

// Immediate practice has no mastery mark and cannot move a scheduled retest.
function recordWarmupResult(previous: LedgerMasteryRecord | undefined, key: string, passed: boolean) {
  const review = previous?.review;
  if (review?.warmupId && key === "warmup:" + review.warmupId) {
    review.warmupId = undefined;
    review.warmupPassed = passed;
  }
}

export type LedgerSnapshotReply = Readonly<{
  ok: true;
  learnerKey: string;
  attemptsCount: number;
  masteryByProblem: Readonly<Record<string, LedgerMasteryRecord>>;
  dueRetests: readonly LedgerDueRetestItem[];
}>;

export type LedgerRecordReply = Readonly<{
  ok: true;
  attemptId: string;
  submittedAt: number;
  deduplicated: boolean;
  learnerKey: string;
  effectiveMark: MasteryMark | null;
  retestDueAt: number | null;
}>;

interface SqliteStatementLike {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

export interface WorkbenchLedgerStore {
  recordExposure(learnerKey: string, problemId: string, nowMs: number): void;
  hasExposure(learnerKey: string, problemId: string, nowMs: number): boolean;
  clearTestExposures?(): void;
  recordAttempt(input: LedgerAttemptInput): LedgerRecordReply;
  getSnapshot(learnerKey: string, nowMs?: number): LedgerSnapshotReply;
  close(): void;
}

const limitProblems = {
  math_lf1: new Set(LF1_ALL_PARAMS.map(([a, b]) => `lf1_${a}_${b}`)),
  math_lf2: new Set(LF2_ALL_PROBLEMS.map(p => p.problemId)),
  math_lf3: new Set(LF3_ALL_PROBLEMS.map(p => p.problemId)),
};
const pageProblems = new Set(CS408_PAGES_ALL.map(p => p.problemId));

function blindFamily(subject: LedgerSubject, id: string): VariantFamily | null {
  if (subject === "math_lf1" || subject === "math_lf2" || subject === "math_lf3") {
    return limitProblems[subject].has(id) ? "lhopital" : null;
  }
  if (subject === "cs408_pages" && (pageProblems.has(id) || /^c408_page_([1-9]|1[01])$/.test(id))) {
    return "page_bits";
  }
  return null;
}

type AttemptFact = Pick<LedgerAttemptInput, "problemId" | "subject" | "firstWrongStep" | "verifiedByRules" | "idempotencyKey">
  & Pick<LedgerRecordReply, "effectiveMark" | "submittedAt" | "attemptId" | "retestDueAt">;

// Project both keys from one durable fact. Retries and historical attempts need no second write.
function createLedgerReplay(learnerKey: string, nowMs: number) {
  const mastery: Record<string, LedgerMasteryRecord> = {};
  const due = new Map<string, LedgerDueRetestItem>();
  let attemptsCount = 0;

  function apply(fact: AttemptFact) {
    attemptsCount++;
    const { problemId, subject, effectiveMark, submittedAt, retestDueAt, firstWrongStep } = fact;
    const colon = problemId.indexOf(":");
    const scopedBare = colon > 0 ? problemId.slice(colon + 1) : null;
    const scopedFamily = scopedBare ? blindFamily(subject, scopedBare) : null;
    const isScopedBlind = scopedFamily !== null && scopedFamily === problemId.slice(0, colon);
    const bareId = isScopedBlind ? scopedBare! : problemId;
    const family = isScopedBlind ? scopedFamily : blindFamily(subject, problemId);
    const key = family ? `${family}:${bareId}` : problemId;

    if (effectiveMark) {
      mastery[problemId] = summarizeMark(mastery[problemId], subject, effectiveMark, submittedAt,
        retestDueAt, fact.attemptId, fact.idempotencyKey);
      if (isScopedBlind && effectiveMark === "●") {
        mastery[bareId] = summarizeMark(mastery[bareId], subject, "●", submittedAt,
          retestDueAt, fact.attemptId, fact.idempotencyKey);
      }
      if (subject === "math1_sprint") due.delete(key);
    } else if (subject === "math1_sprint") {
      recordWarmupResult(mastery[problemId], fact.idempotencyKey, fact.verifiedByRules);
      return;
    }

    if (mastery[bareId]?.mark === "●" || mastery[key]?.mark === "●") {
      due.delete(key);
      due.delete(bareId);
      if (family && mastery[key]?.mark === "○") delete mastery[key];
      return;
    }
    if (retestDueAt === null) return;
    if (family) {
      mastery[key] = { subject, mark: "○", updatedAt: submittedAt, retestDueAt };
    }
    // A later attempt supersedes an overdue slot even while its new window is still closed.
    if (retestDueAt > nowMs) due.delete(key);
    else due.set(key, { problemId: key, subject, dueAt: retestDueAt, firstWrongStep });
  }

  function snapshot(): LedgerSnapshotReply {
    return { ok: true, learnerKey, attemptsCount, masteryByProblem: mastery, dueRetests: [...due.values()] };
  }
  return { apply, snapshot };
}

export function generateLearnerKey(): string {
  return `lk_${crypto.randomBytes(12).toString("hex")}`;
}

export const WORKBENCH_LEARNER_COOKIE = "aistudy_learner_key";

export function readCookieLearnerKey(request: Request): string | null {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k !== WORKBENCH_LEARNER_COOKIE) continue;
    try {
      return normalizeLearnerKey(decodeURIComponent(part.slice(idx + 1).trim()));
    } catch {
      return null;
    }
  }
  return null;
}

export function workbenchAccountKey(scope: { ownerUserId: string; workspaceId: string }) {
  // Account keys can never be used as a guest resume code, request field or cookie.
  return "account_" + crypto.createHash("sha256").update(JSON.stringify([scope.ownerUserId, scope.workspaceId])).digest("base64url");
}

export async function resolveWorkbenchLearnerIdentity(
  request: Request,
  explicitKey?: string | null,
  sessionToken?: string,
): Promise<{ learnerKey: string; shouldSetCookie: boolean; workspaceId?: string } | Response> {
  const expected = request.headers.get("x-opening-session-namespace");
  const { scope } = await tryResolveMath1TutorContext(request);
  const account = scope ? workbenchAccountKey(scope) : undefined;
  if ((expected !== null && expected !== (scope ? `${scope.ownerUserId}:${scope.workspaceId}` : "guest")) ||
      (sessionToken && verifyWorkbenchState(sessionToken).ledgerOwner !== account)) {
    return Response.json({ error: { code: "UNAUTHENTICATED", message: "请确认原账号后重新打开练习。" } },
      { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  if (account && scope) return { learnerKey: account, workspaceId: scope.workspaceId, shouldSetCookie: false };
  const url = new URL(request.url);
  const fromQuery = normalizeLearnerKey(url.searchParams.get("resume"));
  const fromExplicit = normalizeLearnerKey(explicitKey);
  const fromCookie = readCookieLearnerKey(request);
  const chosen = fromQuery ?? fromExplicit ?? fromCookie;
  if (chosen) {
    return { learnerKey: chosen, shouldSetCookie: chosen !== fromCookie };
  }
  return { learnerKey: generateLearnerKey(), shouldSetCookie: true };
}

export function buildWorkbenchLearnerHeaders(
  learnerKey: string,
  shouldSetCookie: boolean,
): HeadersInit {
  const base = { "Cache-Control": "no-store" };
  if (!shouldSetCookie) return base;
  return {
    ...base,
    "Set-Cookie": `${WORKBENCH_LEARNER_COOKIE}=${learnerKey}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`,
  };
}

function loadSqliteConstructor(): (new (dbPath: string) => SqliteDatabaseLike) | null {
  try {
    const req = createRequire(import.meta.url);
    const mod = req("node:sqlite") as { DatabaseSync?: new (p: string) => SqliteDatabaseLike };
    return typeof mod.DatabaseSync === "function" ? mod.DatabaseSync : null;
  } catch {
    return null;
  }
}

export function createWorkbenchLedgerStore(options: { dbPath?: string } = {}): WorkbenchLedgerStore {
  const DatabaseSyncCtor = loadSqliteConstructor();
  const defaultRuntimeDir =
    process.platform !== "win32" && fs.existsSync("/opt/aistudy")
      ? "/opt/aistudy/.runtime"
      : path.resolve(process.cwd(), ".runtime");
  const dbPath =
    options.dbPath ??
    process.env.AISTUDY_WORKBENCH_LEDGER_DB ??
    path.join(defaultRuntimeDir, "workbench-attempt-ledger.sqlite3");

  if (!DatabaseSyncCtor) {
    // Fallback in-memory implementation only if running on Node < 22 without node:sqlite
    const byIdem = new Map<string, LedgerRecordReply>();
    const exposureExpiry = new Map<string, number>();
    const attempts: Array<LedgerAttemptInput & { attemptId: string; effectiveMark: MasteryMark | null; retestDueAt: number | null; submittedAt: number }> = [];
    return {
      recordExposure(learnerKey, problemId, nowMs) {
        for (const [id, expiry] of exposureExpiry) {
          if (expiry < nowMs) exposureExpiry.delete(id);
        }
        const id = JSON.stringify([learnerKey, problemId]);
        exposureExpiry.set(id, Math.max(exposureExpiry.get(id) ?? 0, nowMs + ASSIST_LOCK_TTL_MS));
      },
      hasExposure(learnerKey, problemId, nowMs) {
        return (exposureExpiry.get(JSON.stringify([learnerKey, problemId])) ?? -Infinity) >= nowMs;
      },
      clearTestExposures: () => exposureExpiry.clear(),
      recordAttempt(input) {
        const now = input.nowMs ?? Date.now();
        const idemKey = `${input.learnerKey}|${input.idempotencyKey}`;
        const hit = byIdem.get(idemKey);
        if (hit) return { ...hit, deduplicated: true };
        const effectiveMark: MasteryMark | null = !input.mark
          ? null
          : !input.verifiedByRules || input.assisted || input.firstWrongStep !== null
            ? "○"
            : input.mark;
        const needsRetest = effectiveMark === "○" || input.firstWrongStep !== null;
        const retestDueAt = needsRetest ? now + RETEST_DELAY_MS : null;
        const attemptId = `wbatt_${crypto.randomBytes(10).toString("hex")}`;
        attempts.push({ ...input, attemptId, effectiveMark, retestDueAt, submittedAt: now });
        const out: LedgerRecordReply = {
          ok: true,
          attemptId,
          submittedAt: now,
          deduplicated: false,
          learnerKey: input.learnerKey,
          effectiveMark,
          retestDueAt,
        };
        byIdem.set(idemKey, out);
        return out;
      },
      getSnapshot(learnerKey, nowMs = Date.now()) {
        const replay = createLedgerReplay(learnerKey, nowMs);
        for (const attempt of attempts) {
          if (attempt.learnerKey === learnerKey) replay.apply(attempt);
        }
        return replay.snapshot();
      },
      close() {},
    };
  }

  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSyncCtor(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS workbench_attempt_facts (
      attempt_id TEXT PRIMARY KEY,
      learner_key TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      problem_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      pack_version TEXT NOT NULL,
      verified_by_rules INTEGER NOT NULL,
      first_wrong_step INTEGER,
      assisted INTEGER NOT NULL,
      effective_mark TEXT,
      photo_hash TEXT,
      retest_due_at INTEGER,
      submitted_at INTEGER NOT NULL,
      UNIQUE(learner_key, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS idx_wb_facts_learner ON workbench_attempt_facts(learner_key, submitted_at ASC);
    CREATE TABLE IF NOT EXISTS workbench_exposures (
      learner_key TEXT NOT NULL,
      problem_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (learner_key, problem_id)
    );
    CREATE INDEX IF NOT EXISTS idx_wb_exposure_expiry ON workbench_exposures(expires_at);
  `);

  const stmtFindIdem = db.prepare(
    "SELECT attempt_id, submitted_at, effective_mark, retest_due_at FROM workbench_attempt_facts WHERE learner_key = ? AND idempotency_key = ?",
  );
  const stmtInsert = db.prepare(`
    INSERT INTO workbench_attempt_facts (
      attempt_id, learner_key, idempotency_key, problem_id, subject, pack_version,
      verified_by_rules, first_wrong_step, assisted, effective_mark, photo_hash, retest_due_at, submitted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(learner_key, idempotency_key) DO NOTHING
  `);
  const stmtListByLearner = db.prepare(
    "SELECT * FROM workbench_attempt_facts WHERE learner_key = ? ORDER BY submitted_at ASC, rowid ASC",
  );

  const pruneExposure = db.prepare("DELETE FROM workbench_exposures WHERE expires_at < ?");
  const putExposure = db.prepare(`
    INSERT INTO workbench_exposures (learner_key, problem_id, expires_at) VALUES (?, ?, ?)
    ON CONFLICT (learner_key, problem_id)
    DO UPDATE SET expires_at = MAX(expires_at, excluded.expires_at)
  `);
  const findExposure = db.prepare(
    "SELECT 1 FROM workbench_exposures WHERE learner_key = ? AND problem_id = ? AND expires_at >= ?",
  );
  let closed = false;

  return {
    recordExposure(learnerKey, problemId, nowMs) {
      pruneExposure.run(nowMs);
      putExposure.run(learnerKey, problemId, nowMs + ASSIST_LOCK_TTL_MS);
    },
    hasExposure(learnerKey, problemId, nowMs) {
      return Boolean(findExposure.get(learnerKey, problemId, nowMs));
    },
    clearTestExposures: dbPath === ":memory:" ? () => db.exec("DELETE FROM workbench_exposures") : undefined,
    recordAttempt(input) {
      const now = input.nowMs ?? Date.now();
      // Dual-ledger server invariant: unverified, assisted, or wrong-step attempts strictly cap at ○
      const effectiveMark: MasteryMark | null = !input.mark
        ? null
        : !input.verifiedByRules || input.assisted || input.firstWrongStep !== null
          ? "○"
          : input.mark;
      const needsRetest = effectiveMark === "○" || input.firstWrongStep !== null;
      const retestDueAt = needsRetest ? now + RETEST_DELAY_MS : null;
      const attemptId = `wbatt_${crypto.randomBytes(10).toString("hex")}`;
      const inserted = stmtInsert.run(
        attemptId,
        input.learnerKey,
        input.idempotencyKey,
        input.problemId,
        input.subject,
        PACK_VERSION,
        input.verifiedByRules ? 1 : 0,
        input.firstWrongStep,
        input.assisted ? 1 : 0,
        effectiveMark,
        input.photoHash ?? null,
        retestDueAt,
        now,
      );
      if (!inserted.changes) {
        const existing = stmtFindIdem.get(input.learnerKey, input.idempotencyKey)!;
        return {
          ok: true,
          attemptId: String(existing.attempt_id),
          submittedAt: Number(existing.submitted_at),
          deduplicated: true,
          learnerKey: input.learnerKey,
          effectiveMark: (existing.effective_mark as MasteryMark | null) ?? null,
          retestDueAt: typeof existing.retest_due_at === "number" ? existing.retest_due_at : null,
        };
      }
      return {
        ok: true,
        attemptId,
        submittedAt: now,
        deduplicated: false,
        learnerKey: input.learnerKey,
        effectiveMark,
        retestDueAt,
      };
    },
    getSnapshot(learnerKey, nowMs = Date.now()) {
      const replay = createLedgerReplay(learnerKey, nowMs);
      for (const row of stmtListByLearner.all(learnerKey)) {
        replay.apply({
          problemId: String(row.problem_id),
          subject: row.subject as LedgerSubject,
          effectiveMark: row.effective_mark as MasteryMark | null,
          submittedAt: Number(row.submitted_at),
          retestDueAt: typeof row.retest_due_at === "number" ? row.retest_due_at : null,
          firstWrongStep: typeof row.first_wrong_step === "number" ? row.first_wrong_step : null,
          attemptId: String(row.attempt_id),
          idempotencyKey: String(row.idempotency_key),
          verifiedByRules: row.verified_by_rules === 1,
        });
      }
      return replay.snapshot();
    },
    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}

let defaultStore: WorkbenchLedgerStore | null = null;

export function getDefaultWorkbenchLedgerStore(): WorkbenchLedgerStore {
  if (!defaultStore) {
    const isTest = process.env.NODE_ENV === "test";
    defaultStore = createWorkbenchLedgerStore({ dbPath: isTest ? ":memory:" : undefined });
  }
  return defaultStore;
}

export function resetDefaultLedgerForTests(dbPath = ":memory:"): WorkbenchLedgerStore {
  if (defaultStore) {
    defaultStore.close();
  }
  defaultStore = createWorkbenchLedgerStore({ dbPath });
  return defaultStore;
}
