import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { MasteryMark, WorkbenchSubject } from "./workbench-contract";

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
    return { subject, mark, updatedAt, retestDueAt: dueAt, review };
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
  recordAttempt(input: LedgerAttemptInput): LedgerRecordReply;
  getSnapshot(learnerKey: string, nowMs?: number): LedgerSnapshotReply;
  close(): void;
}

export function normalizeLearnerKey(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^lk_[0-9a-f]{16,48}$/.test(trimmed) ? trimmed : null;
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

export function resolveWorkbenchLearnerIdentity(
  request: Request,
  explicitKey?: string | null,
): { learnerKey: string; shouldSetCookie: boolean } {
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
    const attempts: Array<LedgerAttemptInput & { attemptId: string; effectiveMark: MasteryMark | null; retestDueAt: number | null; submittedAt: number }> = [];
    return {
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
        const mastery: Record<string, LedgerMasteryRecord> = {};
        const dueMap = new Map<string, LedgerDueRetestItem>();
        let count = 0;
        for (const a of attempts) {
          if (a.learnerKey !== learnerKey) continue;
          count += 1;
          if (a.effectiveMark) {
            mastery[a.problemId] = summarizeMark(mastery[a.problemId], a.subject, a.effectiveMark,
              a.submittedAt, a.retestDueAt, a.attemptId, a.idempotencyKey);
            if (a.subject === "math1_sprint" || mastery[a.problemId]?.mark === "●") dueMap.delete(a.problemId);
          } else if (a.subject === "math1_sprint") {
            recordWarmupResult(mastery[a.problemId], a.idempotencyKey, a.verifiedByRules);
          }
          if (a.retestDueAt !== null && mastery[a.problemId]?.mark !== "●" && a.retestDueAt <= nowMs) {
            dueMap.set(a.problemId, {
              problemId: a.problemId,
              subject: a.subject,
              dueAt: a.retestDueAt,
              firstWrongStep: a.firstWrongStep,
            });
          }
        }
        return {
          ok: true,
          learnerKey,
          attemptsCount: count,
          masteryByProblem: mastery,
          dueRetests: [...dueMap.values()],
        };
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

  let closed = false;

  return {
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
      const rows = stmtListByLearner.all(learnerKey);
      const mastery: Record<string, LedgerMasteryRecord> = {};
      const dueMap = new Map<string, LedgerDueRetestItem>();
      for (const r of rows) {
        const pid = String(r.problem_id);
        const subj = r.subject as LedgerSubject;
        const effMark = (r.effective_mark as MasteryMark | null) ?? null;
        const subAt = Number(r.submitted_at);
        const dueAt = typeof r.retest_due_at === "number" ? r.retest_due_at : null;
        const wrongStep = typeof r.first_wrong_step === "number" ? r.first_wrong_step : null;
        if (effMark === "●" || effMark === "○") {
          mastery[pid] = summarizeMark(mastery[pid], subj, effMark, subAt, dueAt,
            String(r.attempt_id), String(r.idempotency_key));
          if (subj === "math1_sprint" || mastery[pid]?.mark === "●") dueMap.delete(pid);
        } else if (subj === "math1_sprint") {
          recordWarmupResult(mastery[pid], String(r.idempotency_key), r.verified_by_rules === 1);
        }
        if (dueAt !== null && mastery[pid]?.mark !== "●" && dueAt <= nowMs) {
          dueMap.set(pid, {
            problemId: pid,
            subject: subj,
            dueAt,
            firstWrongStep: wrongStep,
          });
        }
      }
      return {
        ok: true,
        learnerKey,
        attemptsCount: rows.length,
        masteryByProblem: mastery,
        dueRetests: [...dueMap.values()],
      };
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
