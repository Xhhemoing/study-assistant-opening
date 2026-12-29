import "server-only";
import crypto from "node:crypto";
import {
  decideBlindMark,
  generateStructuralVariant,
  mintTrustedServerUtcMs,
  projectBlindClientView,
  verifyStructuralVariant,
  type BlindClientProblemView,
  type BlindMasteryMark,
  type LockedBlindReservation,
  type StructuralIdentity,
  type VariantFamily,
} from "@aistudy/domain";
import { resolveMath1SyncIdentity } from "./math1-cloud-service";
import {
  buildWorkbenchLearnerHeaders,
  getDefaultWorkbenchLedgerStore,
  resolveWorkbenchLearnerIdentity,
  type WorkbenchLedgerStore,
} from "./workbench-ledger-service";

export type BlindVariantRequest =
  | Readonly<{
      action: "schedule";
      family: VariantFamily;
      problemId: string;
      syncCode?: string;
    }>
  | Readonly<{
      action: "issue";
      family: VariantFamily;
      problemId: string;
      syncCode?: string;
    }>
  | Readonly<{
      action: "submit";
      family: VariantFamily;
      problemId: string;
      itemId: string;
      reservationToken: string;
      mutationId: string;
      rawAnswer: unknown;
      assisted?: boolean;
      syncCode?: string;
    }>;

export type BlindVariantDeps = Readonly<{
  ledger?: WorkbenchLedgerStore;
  nowMs?: () => number;
  env?: NodeJS.ProcessEnv;
}>;

function resolveBlindHmacSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET is required in production for blind-variant sealing");
  }
  return "aistudy-blind-variant-local-dev";
}

function deriveBlindSeedHex(learnerKey: string, problemKey: string, dueAt: number, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`sv1:${learnerKey}:${problemKey}:${dueAt}`)
    .digest("hex");
}

function buildCanonicalBaseline(family: VariantFamily, problemId: string): StructuralIdentity {
  const skillId = `${family}.${problemId}`;
  return {
    skillId,
    shapeKey: `baseline:${family}:${problemId}`,
    decisions: [`canonical_baseline:${family}`],
    exactContentHash: crypto.createHash("sha256").update(`baseline:${family}:${problemId}`).digest("hex").slice(0, 16),
  };
}

type SignedReservationPayload = Readonly<{
  itemId: string;
  learnerKey: string;
  issuedAt: number;
  eligibleAt: number;
  historyRev: string;
}>;

function signReservationToken(payload: SignedReservationPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifyReservationToken(token: string, secret: string): SignedReservationPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<SignedReservationPayload>;
    if (
      typeof parsed.itemId !== "string"
      || typeof parsed.learnerKey !== "string"
      || !Number.isSafeInteger(parsed.issuedAt)
      || !Number.isSafeInteger(parsed.eligibleAt)
      || typeof parsed.historyRev !== "string"
    ) {
      return null;
    }
    return parsed as SignedReservationPayload;
  } catch {
    return null;
  }
}

function toSubject(family: VariantFamily) {
  return family === "page_bits" || family === "list_unlink" || family === "pv"
    ? ("cs408_pages" as const)
    : ("math_lf1" as const);
}

export async function handleStructuralBlindVariant(
  request: Request,
  input: BlindVariantRequest,
  deps: BlindVariantDeps = {},
): Promise<Response> {
  // Only an explicit sync-code session uses a separate ledger from verify and ledger.
  const sync = input.syncCode ? await resolveMath1SyncIdentity(request, input.syncCode) : null;
  const identity = sync?.mode === "sync_code"
    ? { learnerKey: sync.scopeHash, shouldSetCookie: false }
    : await resolveWorkbenchLearnerIdentity(request);
  if (identity instanceof Response) return identity;
  const { learnerKey, shouldSetCookie } = identity;
  const headers = buildWorkbenchLearnerHeaders(learnerKey, shouldSetCookie);
  const ledger = deps.ledger ?? getDefaultWorkbenchLedgerStore();
  const now = (deps.nowMs ?? Date.now)();
  const subject = toSubject(input.family);
  const problemKey = `${input.family}:${input.problemId}`;

  const snapshot = ledger.getSnapshot(learnerKey, now);
  const existing = snapshot.masteryByProblem[problemKey];

  if (input.action === "schedule") {
    if (existing?.mark === "●") {
      return Response.json({ status: "settled", dueAt: null, now }, { headers });
    }
    if (!existing || existing.retestDueAt === null) {
      const rec = ledger.recordAttempt({
        learnerKey,
        idempotencyKey: `sv-schedule:${problemKey}:${existing?.updatedAt ?? 0}`,
        problemId: problemKey,
        subject,
        verifiedByRules: false,
        firstWrongStep: null,
        assisted: true,
        mark: "○",
        nowMs: now,
      });
      return Response.json({ status: "waiting", dueAt: rec.retestDueAt, now }, { headers });
    }
    return Response.json({ status: "waiting", dueAt: existing.retestDueAt, now }, { headers });
  }

  if (existing?.mark === "●") {
    return Response.json(
      { kind: "rejected", status: "settled", messageZh: "该知识点已完成 48 小时独立认证，无需重复闭卷。" },
      { status: 409, headers },
    );
  }

  const dueAt = existing?.retestDueAt ?? null;
  if (!dueAt) {
    return Response.json(
      { kind: "rejected", status: "not_scheduled", messageZh: "当前知识点尚未排入 48 小时闭卷复测。" },
      { status: 409, headers },
    );
  }
  if (now < dueAt) {
    return Response.json(
      {
        kind: "rejected",
        status: "waiting",
        dueAt,
        remainingMs: dueAt - now,
        messageZh: "距离 48 小时独立复测开启时间未到，暂不能提前认证。",
      },
      { status: 409, headers },
    );
  }

  const secret = resolveBlindHmacSecret(deps.env);
  const baseline = buildCanonicalBaseline(input.family, input.problemId);
  const seedHex = deriveBlindSeedHex(learnerKey, problemKey, dueAt, secret);
  const generated = generateStructuralVariant({
    family: input.family,
    seedHex,
    baseline,
  });
  if (generated.kind === "no_variant") {
    return Response.json(
      { kind: "rejected", status: "pool_exhausted", messageZh: "当前题族无可用未曝光结构变式。" },
      { status: 409, headers },
    );
  }

  const expectedItemId = `sv1:${problemKey}:${dueAt}`;
  const currentHistoryRev = String(existing?.updatedAt ?? dueAt);

  if (input.action === "issue") {
    const view: BlindClientProblemView = projectBlindClientView(generated.sealed, expectedItemId);
    const reservationToken = signReservationToken(
      { itemId: expectedItemId, learnerKey, issuedAt: now, eligibleAt: dueAt, historyRev: currentHistoryRev },
      secret,
    );
    return Response.json(
      { status: "ready", eligibleAt: dueAt, issuedAt: now, reservationToken, problem: view },
      { headers },
    );
  }

  // submit
  const signed = verifyReservationToken(input.reservationToken, secret);
  if (!signed || signed.itemId !== expectedItemId || signed.learnerKey !== learnerKey || input.itemId !== expectedItemId) {
    return Response.json(
      { kind: "rejected", mark: "unverified" satisfies BlindMasteryMark, passed: false, messageZh: "闭卷凭据无效或与当前复测窗口不匹配。" },
      { status: 409, headers },
    );
  }

  const interveningExposure = signed.historyRev !== currentHistoryRev;
  const proof = verifyStructuralVariant(generated.sealed, input.rawAnswer);
  const eligibleAt = mintTrustedServerUtcMs(signed.eligibleAt);
  const issuedAt = mintTrustedServerUtcMs(signed.issuedAt);
  const submittedAt = mintTrustedServerUtcMs(now);
  const reservation: LockedBlindReservation = {
    retestId: expectedItemId,
    attemptId: input.mutationId,
    itemVersionId: `${generated.sealed.record.family}:${generated.sealed.record.generatorVersion}`,
    identity: generated.sealed.record.identity,
    historyRevisionAtIssue: signed.historyRev,
    issuedAt,
    eligibleAt,
  };
  const mark = decideBlindMark(
    reservation,
    {
      scopeMatches: true,
      reservationMatches: true,
      firstCommittedSubmit: true,
      submittedAt,
      assistance: input.assisted ? "hinted" : "independent",
      interveningLearningOrOtherExposure: interveningExposure,
    },
    proof,
  );
  const passed = mark === "E2";
  const persisted = ledger.recordAttempt({
    learnerKey,
    idempotencyKey: `sv-submit:${expectedItemId}`,
    problemId: problemKey,
    subject,
    verifiedByRules: proof.outcome === "correct",
    firstWrongStep: proof.outcome === "correct" ? null : 1,
    assisted: Boolean(input.assisted) || interveningExposure,
    mark: passed ? "●" : "○",
    nowMs: now,
  });

  if (persisted.deduplicated) {
    return Response.json(
      {
        kind: "rejected",
        mark: "unverified" satisfies BlindMasteryMark,
        passed: false,
        deduplicated: true,
        effectiveMark: persisted.effectiveMark,
        messageZh: "本次闭卷复测已提交，无法重复改答。",
      },
      { status: 409, headers },
    );
  }

  const messageZh = passed
    ? "48 小时闭卷结构变式独立通过，已升级为实心掌握认证。"
    : mark === "assisted_current" || interveningExposure
      ? "本次存在受助或中途翻看记录（受助零权），已顺延 48 小时重新安排独立复测。"
      : "闭卷答案未通过结构验算，已顺延 48 小时重新安排独立复测。";

  return Response.json(
    {
      kind: "committed",
      mark,
      passed,
      deduplicated: false,
      effectiveMark: persisted.effectiveMark,
      nextDueAt: persisted.retestDueAt,
      messageZh,
    },
    { headers },
  );
}
