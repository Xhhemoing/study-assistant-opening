import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { loadEnv } from "@aistudy/config";
import { cardReviewKind, reviewGradeSchema, type ReviewState } from "@aistudy/contracts";
import {
  CardRepositoryError, createCardRepository, lockWorkspaceLearningHistory, openingRedisEndpoint,
  runWithNestedTutorStreamFences, withOpeningTutorStreamFenceCommit, type CardQueueEntry, type CardRecord,
  type CardRepository,
} from "@aistudy/database";
import {
  computeOfflineOutboxPayloadFingerprint, createInitialOfflineFsrsSnapshot, MAX_OFFLINE_LEASE_CARDS, OFFLINE_LEASE_TTL_MS,
  type OfflineFlashcardLease, type ServerFlashcardSnapshot,
} from "@aistudy/domain/offline-companion-bridge";
import { issueReviewQueueOfflineLease, reconcileReviewQueueOfflineOutbox } from "@aistudy/domain/srs/offline-lease-bridge";
import { Redis } from "ioredis";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import type { Principal } from "../../../lib/authorization";
import { ApiError, type AuthRuntime } from "../../auth/service";
import { resolveWorkspaceTimeZoneForScope } from "../../review/review-service";
import { offlineFlashcardLeaseSchema } from "./offline-lease-storage";

export type ActiveOfflineLease = { lease: OfflineFlashcardLease; receiptKeySecret: string };
export type OfflineLeaseStore = {
  read: () => Promise<ActiveOfflineLease | null>;
  write: (active: ActiveOfflineLease, previousLeaseId: string | null) => Promise<void>;
};
export type OfflineLeaseTransaction = {
  listDue: (now: Date) => Promise<CardQueueEntry[]>;
  readCard: (id: string) => Promise<{ card: CardRecord; state: ReviewState | null } | null>;
  receiptKeys: (prefix: string) => Promise<string[]>;
  grade: (input: Omit<Parameters<CardRepository["grade"]>[0], "workspaceId" | "ownerUserId">) => Promise<boolean>;
};

const issueScopeSchema = z.object({ learnerId: z.string().uuid(), workspaceId: z.string().uuid() });
const scopeRefSchema = z.object({ leaseId: z.string().uuid(), workspaceId: z.string().uuid(), learnerId: z.string().uuid() });
const entrySchema = z.object({
  leaseId: z.string().uuid(), cardId: z.string().uuid(), seq: z.number().int().min(1).max(MAX_OFFLINE_LEASE_CARDS),
  expectedCardRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), rating: reviewGradeSchema,
  clientReviewedAtMs: z.number().finite().nullable().optional(), responseSummary: z.string().max(2000).nullable().optional(),
  delayedCheck: z.unknown().optional(), transferVerified: z.unknown().optional(), promoteMastery: z.unknown().optional(),
});
const reconcileSchema = z.object({ lease: scopeRefSchema, entries: z.array(entrySchema).max(MAX_OFFLINE_LEASE_CARDS) });

type EntryRef = { seq: number; cardId: string };
type EntryIssue = EntryRef & { code: string };
export type OfflineLeaseSyncResult = {
  settled: EntryRef[]; rejected: EntryIssue[]; duplicate: EntryRef[]; appliedCount: number; errors: EntryIssue[];
};

const entryRef = ({ seq, cardId }: EntryRef): EntryRef => ({ seq, cardId });

function cardSnapshot(card: CardRecord, state: ReviewState | null): ServerFlashcardSnapshot {
  if (!state) return createInitialOfflineFsrsSnapshot(card.id, Date.parse(card.createdAt), card.contentVersion);
  const fsrs = state.fsrs;
  const updatedAtMs = Date.parse(state.updatedAt);
  const fsrsReviewedAtMs = fsrs?.lastReview ? Date.parse(fsrs.lastReview) : null;
  return {
    cardId: card.id,
    // Content edits and grading both advance this revision, including reviews within one ms.
    revision: card.contentVersion + state.reps,
    lastServerReviewedAtMs: fsrsReviewedAtMs ?? (state.lastGrade ? updatedAtMs : null),
    dueAtMs: Date.parse(state.dueAt),
    intervalDays: state.intervalDays,
    reps: state.reps,
    lapses: state.lapses,
    lastGrade: state.lastGrade,
    updatedAtMs,
    fsrs: fsrs ? { ...fsrs, lastReviewAtMs: fsrsReviewedAtMs } : null,
  };
}

export async function issueOfflineLease(tx: OfflineLeaseTransaction, store: OfflineLeaseStore, principal: Principal, nowMs = Date.now()) {
  const queue = await tx.listDue(new Date(nowMs));
  const serverCards = new Map(queue.filter(({ card }) => cardReviewKind(card) === "concept")
    .map(({ card, state }) => [card.id, cardSnapshot(card, state)]));
  const previous = serverCards.size > 0 ? await store.read() : null;
  const issued = issueReviewQueueOfflineLease({ queue, serverCards, leaseId: randomUUID(), workspaceId: principal.workspaceId,
    learnerId: principal.userId, issuedAtMs: nowMs, existingActiveLease: previous?.lease });
  if (!issued.ok && issued.code !== "empty_lease_cards") {
    throw new ApiError("VALIDATION", "暂时无法生成离线卡包。", issued.httpStatus);
  }
  const lease = issued.ok ? issued.lease : null;
  if (lease) await store.write({ lease, receiptKeySecret: randomUUID() }, previous?.lease.leaseId ?? null);
  const issuedCount = lease?.cards.length ?? 0;
  return { lease, issuedCount, skippedCount: queue.length - issuedCount, maxCards: MAX_OFFLINE_LEASE_CARDS };
}

export function parseOfflineLeaseIssue(principal: Principal, input: unknown) {
  const parsed = issueScopeSchema.parse(input);
  if (parsed.learnerId !== principal.userId || parsed.workspaceId !== principal.workspaceId) {
    throw new ApiError("WORKSPACE_FORBIDDEN", "当前页面账户或学习空间已变更，请刷新后再下载离线卡包。", 403);
  }
  return parsed;
}

export function parseOfflineLeaseReconcile(principal: Principal, input: unknown) {
  const parsed = reconcileSchema.parse(input);
  if (parsed.lease.learnerId !== principal.userId || parsed.lease.workspaceId !== principal.workspaceId) {
    throw new ApiError("WORKSPACE_FORBIDDEN", "离线卡包不属于当前账户或学习空间。", 403);
  }
  return parsed;
}

export async function reconcileOfflineLease(tx: OfflineLeaseTransaction, store: OfflineLeaseStore, principal: Principal,
  { lease: submitted, entries }: ReturnType<typeof parseOfflineLeaseReconcile>, nowMs = Date.now()): Promise<OfflineLeaseSyncResult> {
  const summary: OfflineLeaseSyncResult = { settled: [], rejected: [], duplicate: [], appliedCount: 0, errors: [] };
  if (!entries.length) return summary;
  const active = await store.read();
  if (!active || active.lease.leaseId !== submitted.leaseId) {
    const code = active ? "lease_superseded" : "lease_unavailable";
    summary.rejected = entries.map(entry => ({ ...entryRef(entry), code }));
    return summary;
  }

  const { lease, receiptKeySecret } = active;
  const prefix = `offline-lease:${lease.leaseId}:`;
  const receiptKey = (seq: number, fingerprint: string) => {
    const payload = `${prefix}${seq}:${fingerprint}`;
    // Online grading also accepts caller-supplied keys. Verify offline receipts with a server-only key.
    return `${payload}:${createHmac("sha256", receiptKeySecret).update(payload).digest("hex")}`;
  };
  const settledKeys = await tx.receiptKeys(prefix);
  const receipts = new Map<number, string>();
  for (const key of settledKeys) {
    const [seq, fingerprint] = key.slice(prefix.length).split(":");
    if (seq && fingerprint && receiptKey(Number(seq), fingerprint) === key) receipts.set(Number(seq), fingerprint);
  }
  const terminal: Array<{ entry: z.infer<typeof entrySchema>; duplicate: boolean }> = [];
  const pending = entries.filter((entry) => {
    const fingerprint = entry.leaseId.toLowerCase() === lease.leaseId ? receipts.get(entry.seq) : undefined;
    if (!fingerprint) return true;
    terminal.push({ entry, duplicate: computeOfflineOutboxPayloadFingerprint(entry) === fingerprint });
    return false;
  });
  for (const { entry, duplicate } of terminal) {
    if (duplicate) summary.duplicate.push(entryRef(entry));
    else summary.rejected.push({ ...entryRef(entry), code: "seq_payload_mismatch" });
  }
  if (!pending.length) return summary;

  const leasedIds = new Set(lease.cards.map(card => card.cardId));
  const ids = new Set(pending.map(entry => entry.cardId.toLowerCase()).filter(id => leasedIds.has(id)));
  const serverCards = new Map<string, ServerFlashcardSnapshot>();
  await Promise.all([...ids].map(async (id) => {
    const current = await tx.readCard(id);
    if (!current) return;
    const { card, state } = current;
    if (card.ownerUserId !== principal.userId || cardReviewKind(card) !== "concept" || card.archived || card.autoPaused
      || (card.pausedUntil && Date.parse(card.pausedUntil) > nowMs)) return;
    serverCards.set(id, cardSnapshot(card, state));
  }));

  const reconciled = reconcileReviewQueueOfflineOutbox({ lease, entries: pending, serverCards, serverReceiptAtMs: nowMs });
  if (!reconciled.ok) {
    const target = reconciled.leaseStatus === "invalid_server_clock" ? summary.errors : summary.rejected;
    target.push(...pending.map(entry => ({ ...entryRef(entry), code: reconciled.leaseStatus })));
    return summary;
  }
  const committed = new Set<number>();
  for (const result of reconciled.results) {
    const ref = entryRef(result);
    if (result.outcome === "replayed") {
      if (committed.has(result.seq)) summary.duplicate.push(ref);
      continue;
    }
    if (result.outcome !== "settled") {
      summary.rejected.push({ ...ref, code: result.outcome });
      continue;
    }
    try {
      const created = await tx.grade({ cardId: result.cardId, grade: result.effectiveRating, assisted: true,
        occurredAt: new Date(result.effectiveReviewedAtMs).toISOString(),
        // Store the domain's fingerprint in the grade event's key so a committed write and its receipt are atomic.
        idempotencyKey: receiptKey(result.seq, result.payloadFingerprint) });
      committed.add(result.seq);
      if (created) summary.settled.push(ref);
      else summary.duplicate.push(ref);
    } catch (error) {
      if (error instanceof CardRepositoryError) summary.rejected.push({ ...ref, code: "card_unavailable" });
      else summary.errors.push({ ...ref, code: "grade_unavailable" });
    }
  }
  summary.appliedCount = summary.settled.length;
  return summary;
}

let redis: Redis | undefined;
const activeLeaseSchema = z.object({ lease: offlineFlashcardLeaseSchema, receiptKeySecret: z.string().uuid() });

function leaseStore(principal: Principal): OfflineLeaseStore {
  if (!redis) {
    redis = new Redis(openingRedisEndpoint(loadEnv(process.env).redisUrl).url, {
      connectTimeout: 2000, commandTimeout: 2000, maxRetriesPerRequest: 1,
    });
    redis.on("error", () => undefined);
  }
  const client = redis;
  const key = `opening:review:offline-lease:v1:${principal.workspaceId}:${principal.userId}`;
  return {
    async read() {
      const stored = await client.get(key);
      return stored ? activeLeaseSchema.parse(JSON.parse(stored)) : null;
    },
    async write(active, previousLeaseId) {
      // A timed-out Redis write cannot overwrite a newer issue after the database lock is released.
      // Keep the expiry reason available for one lease period after the pack closes.
      const stored = await client.eval(`
        local current = redis.call('GET', KEYS[1])
        local previous = ''
        if current then previous = cjson.decode(current).lease.leaseId end
        if previous ~= ARGV[1] then return 0 end
        redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
        return 1
      `, 1, key, previousLeaseId ?? "", JSON.stringify(active), OFFLINE_LEASE_TTL_MS * 2);
      if (stored !== 1) throw new ApiError("CONFLICT", "离线卡包已更新，请重新下载。", 409);
    },
  };
}

function transactionCardRepository(tx: TransactionSql): CardRepository {
  // grade() normally owns a transaction. Keep its invariants and post-commit fences under this workspace lock.
  const client = new Proxy(tx, { get(target, key, receiver) {
    if (key === "begin") return (execute: (nested: TransactionSql) => Promise<unknown>) =>
      target.savepoint(nested => runWithNestedTutorStreamFences(tx, nested, execute));
    return Reflect.get(target, key, receiver);
  } }) as unknown as Sql;
  return createCardRepository(client);
}

export function withOfflineLeaseScope<T>(runtime: AuthRuntime, principal: Principal,
  operation: (tx: OfflineLeaseTransaction, store: OfflineLeaseStore) => Promise<T>): Promise<T> {
  const scope = { workspaceId: principal.workspaceId, ownerUserId: principal.userId };
  return withOpeningTutorStreamFenceCommit(runtime.sql, async (tx) => {
    await lockWorkspaceLearningHistory(tx, scope);
    const cards = transactionCardRepository(tx);
    return operation({
      async listDue(now) {
        const timeZone = await resolveWorkspaceTimeZoneForScope({ ...runtime, sql: tx as Sql }, scope);
        return cards.listQueue({ ...scope, mode: "auto", now, timeZone });
      },
      async readCard(cardId) {
        try {
          const card = await cards.getCard({ workspaceId: scope.workspaceId, cardId });
          return { card, state: await cards.getState({ ...scope, cardId }) };
        } catch (error) {
          if (error instanceof CardRepositoryError && error.code === "NOT_FOUND") return null;
          throw error;
        }
      },
      async receiptKeys(prefix) {
        const rows = await tx<{ idempotency_key: string }[]>`SELECT idempotency_key FROM learning_events
          WHERE workspace_id=${scope.workspaceId} AND owner_user_id=${scope.ownerUserId}
            AND type='review' AND idempotency_key LIKE ${`${prefix}%`}`;
        return rows.map(row => row.idempotency_key);
      },
      async grade(input) { return (await cards.grade({ ...input, ...scope })).created; },
    }, leaseStore(principal));
  });
}
