import crypto from "node:crypto";
import type { PublicCompiledExamItem } from "@aistudy/domain";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { challenges, isGauntletPackKey, type GauntletPackKey, TRY_GAUNTLET_PACKS } from "./challenges";

export type PartnerPackId = GauntletPackKey;
export type PartnerProfile = {
  ref: string | null;
  mode: "public" | "club" | "teacher";
  brandTitle: string;
  subtitle: string;
  teacherName: string | null;
  wechatId: string | null;
  qrImageUrl: string | null;
  ctaLabel: string | null;
  packId: PartnerPackId;
};
export type CohortQuestionStat = {
  challengeId: string;
  topic: string;
  attempts: number;
  trappedCount: number;
  trapRatePct: number;
  topWrongStep: number | null;
};
export type CohortReportSummary = {
  ref: string;
  uniqueVisitors: number;
  completedVisitors: number;
  totalAttempts: number;
  ctaClicks: number;
  questionStats: CohortQuestionStat[];
};

const REF_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,39}$/;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "prototype", "constructor", "toString", "valueOf", "hasOwnProperty"]);
const MAX_COHORT_BUCKETS = 64;

const BUILTIN_PROFILES: Record<string, Omit<PartnerProfile, "ref">> = {
  club_math: {
    mode: "club",
    brandTitle: "理工社团公益学情挑战 · 高数期末排雷",
    subtitle: "纯公益匿名自测 · 不收姓名手机号 · 3 分钟揪出期末推导漏步",
    teacherName: null, wechatId: null, qrImageUrl: null, ctaLabel: null, packId: "math_finals",
  },
  club_408: {
    mode: "club",
    brandTitle: "计算机社团公益学情挑战 · 408 核心排雷",
    subtitle: "纯公益匿名自测 · 不收姓名手机号 · 3 分钟揪出操作系统与计网盲区",
    teacherName: null, wechatId: null, qrImageUrl: null, ctaLabel: null, packId: "cs408_finals",
  },
};

export function normalizePartnerRef(rawRef?: string | string[] | null): string | null {
  if (typeof rawRef !== "string") return null;
  const trimmed = rawRef.trim();
  if (!REF_KEY_RE.test(trimmed) || FORBIDDEN_PROTO_KEYS.has(trimmed)) return null;
  return trimmed;
}

function loadEnvPartnerProfiles(): Record<string, Partial<Omit<PartnerProfile, "ref">>> {
  const raw = process.env.OPENING_PARTNER_REFS_JSON?.trim();
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, Partial<Omit<PartnerProfile, "ref">>>)
      : {};
  } catch {
    return {};
  }
}

export function isRegisteredPartnerRef(ref: string): boolean {
  if (ref === "public") return true;
  if (!normalizePartnerRef(ref)) return false;
  if (Object.hasOwn(BUILTIN_PROFILES, ref) || /^club_[a-z0-9_]{1,24}$/i.test(ref)) return true;
  return Object.hasOwn(loadEnvPartnerProfiles(), ref);
}

export function resolvePartnerProfile(
  rawRef?: string | string[] | null,
  rawPackOverride?: string | string[] | null,
): PartnerProfile {
  const ref = normalizePartnerRef(rawRef);
  const packOverride = isGauntletPackKey(rawPackOverride) ? rawPackOverride : null;

  if (ref) {
    const envMap = loadEnvPartnerProfiles();
    const custom = Object.hasOwn(envMap, ref)
      ? envMap[ref]
      : Object.hasOwn(BUILTIN_PROFILES, ref)
        ? BUILTIN_PROFILES[ref]
        : undefined;
    if (custom) {
      const mode = custom.mode === "teacher" || custom.mode === "club" ? custom.mode : "club";
      const packId = packOverride ?? (isGauntletPackKey(custom.packId) ? custom.packId : "math_finals");
      const teacherName = mode === "teacher" && typeof custom.teacherName === "string" ? custom.teacherName.slice(0, 32) : null;
      const wechatId = mode === "teacher" && typeof custom.wechatId === "string" ? custom.wechatId.slice(0, 48) : null;
      return {
        ref,
        mode,
        brandTitle: (typeof custom.brandTitle === "string" && custom.brandTitle.trim())
          ? custom.brandTitle.trim().slice(0, 60)
          : TRY_GAUNTLET_PACKS[packId].title,
        subtitle: (typeof custom.subtitle === "string" && custom.subtitle.trim())
          ? custom.subtitle.trim().slice(0, 100)
          : "免注册 3 道高频必挂题 · 点选揪出推导死穴（全程零个人信息采集）",
        teacherName,
        wechatId,
        qrImageUrl: mode === "teacher" && typeof custom.qrImageUrl === "string" ? custom.qrImageUrl.slice(0, 300) : null,
        ctaLabel: mode === "teacher"
          ? (typeof custom.ctaLabel === "string" && custom.ctaLabel.trim()
              ? custom.ctaLabel.trim().slice(0, 60)
              : `免费领这 3 题满分避坑讲义（加${teacherName ?? "辅导老师"}微信）`)
          : null,
        packId,
      };
    }
    const fallbackPack = packOverride ?? (ref.includes("408") || ref.includes("cs") ? "cs408_finals" : "math_finals");
    return {
      ref, mode: "club", brandTitle: TRY_GAUNTLET_PACKS[fallbackPack].title,
      subtitle: "纯匿名群体学情排雷 · 免登录 3 分钟测出高频丢分步",
      teacherName: null, wechatId: null, qrImageUrl: null, ctaLabel: null, packId: fallbackPack,
    };
  }
  const defaultPack = packOverride ?? "math_finals";
  return {
    ref: null, mode: "public", brandTitle: TRY_GAUNTLET_PACKS[defaultPack].title,
    subtitle: "找出最先出错的一步，再选原因。不用登录。",
    teacherName: null, wechatId: null, qrImageUrl: null, ctaLabel: null, packId: defaultPack,
  };
}

type CohortBucket = {
  visitors: Set<string>;
  answered: Map<string, Set<string>>;
  ctaClickVisitors: Set<string>;
  questions: Map<string, { attempts: number; trappedCount: number; wrongStepCounts: Map<number, number> }>;
};
const memoryCohorts = new Map<string, CohortBucket>();

function cohortDiskFile(ref: string): string | null {
  if (process.env.NODE_ENV === "test") return null;
  const configured = process.env.AISTUDY_MATH1_SYNC_DIR?.trim();
  const baseDir = configured
    ? path.resolve(configured, "cohorts")
    : process.platform !== "win32" && fs.existsSync("/opt/aistudy")
      ? "/opt/aistudy/.runtime/partner-cohorts"
      : path.join(os.tmpdir(), "aistudy-opening-cohorts");
  return path.join(baseDir, `${ref}.json`);
}

function parseBucketFromDisk(ref: string): CohortBucket | null {
  const diskFile = cohortDiskFile(ref);
  if (!diskFile || !fs.existsSync(diskFile)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(diskFile, "utf8")) as {
      visitors?: string[]; ctaClickVisitors?: string[];
      answered?: Record<string, string[]>;
      questions?: Record<string, { attempts: number; trappedCount: number; wrongStepCounts: Record<string, number> }>;
    };
    const fresh: CohortBucket = { visitors: new Set(parsed.visitors ?? []), answered: new Map(), ctaClickVisitors: new Set(parsed.ctaClickVisitors ?? []), questions: new Map() };
    for (const key of fresh.visitors) {
      const ids = parsed.answered?.[key];
      if (Array.isArray(ids)) fresh.answered.set(key, new Set(ids.filter(id => typeof id === "string")));
    }
    for (const [cid, q] of Object.entries(parsed.questions ?? {})) {
      const stepMap = new Map<number, number>();
      for (const [s, c] of Object.entries(q.wrongStepCounts ?? {})) stepMap.set(Number(s), Number(c));
      fresh.questions.set(cid, { attempts: Number(q.attempts) || 0, trappedCount: Number(q.trappedCount) || 0, wrongStepCounts: stepMap });
    }
    return fresh;
  } catch {
    return null;
  }
}

function getOrCreateWritableBucket(ref: string): CohortBucket {
  const existing = memoryCohorts.get(ref);
  if (existing) return existing;
  if (memoryCohorts.size >= MAX_COHORT_BUCKETS) {
    const oldestKey = memoryCohorts.keys().next().value;
    if (oldestKey !== undefined) memoryCohorts.delete(oldestKey);
  }
  const bucket: CohortBucket = parseBucketFromDisk(ref) ?? { visitors: new Set(), answered: new Map(), ctaClickVisitors: new Set(), questions: new Map() };
  memoryCohorts.set(ref, bucket);
  return bucket;
}

function flushBucketToDisk(ref: string, bucket: CohortBucket): void {
  const diskFile = cohortDiskFile(ref);
  if (!diskFile) return;
  try {
    fs.mkdirSync(path.dirname(diskFile), { recursive: true });
    const questions: Record<string, unknown> = {};
    for (const [cid, q] of bucket.questions) {
      questions[cid] = { attempts: q.attempts, trappedCount: q.trappedCount, wrongStepCounts: Object.fromEntries(q.wrongStepCounts) };
    }
    const tmp = `${diskFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    const visitors = [...bucket.visitors].slice(-5000);
    fs.writeFileSync(tmp, JSON.stringify({
      visitors,
      answered: Object.fromEntries(visitors.map(key => [key, [...(bucket.answered.get(key) ?? [])]])),
      ctaClickVisitors: [...bucket.ctaClickVisitors].slice(-5000),
      questions,
    }), "utf8");
    fs.renameSync(tmp, diskFile);
  } catch { /* non-fatal in read-only env */ }
}

export function recordCohortAttempt(input: {
  ref: string; packId: PartnerPackId; challengeId: string; step: number; reason: number;
  stepCorrect: boolean; reasonCorrect: boolean; visitorKey: string;
}): boolean {
  const safeRef = normalizePartnerRef(input.ref);
  if (!safeRef || !isRegisteredPartnerRef(safeRef)) return false;
  const bucket = getOrCreateWritableBucket(safeRef);
  const key = input.visitorKey.slice(0, 64);
  bucket.visitors.add(key);
  const ids = bucket.answered.get(key) ?? new Set<string>();
  ids.add(input.challengeId);
  bucket.answered.set(key, ids);
  countTryStage("submitted", key);
  if (TRY_GAUNTLET_PACKS[input.packId].challengeIds.every(id => ids.has(id))) countTryStage("completed", key);
  const q = bucket.questions.get(input.challengeId) ?? { attempts: 0, trappedCount: 0, wrongStepCounts: new Map() };
  q.attempts += 1;
  if (!input.stepCorrect || !input.reasonCorrect) {
    q.trappedCount += 1;
    if (!input.stepCorrect) {
      q.wrongStepCounts.set(input.step, (q.wrongStepCounts.get(input.step) ?? 0) + 1);
    }
  }
  bucket.questions.set(input.challengeId, q);
  flushBucketToDisk(safeRef, bucket);
  return true;
}

export function recordCohortCtaClick(input: { ref: string; visitorKey: string }): boolean {
  const safeRef = normalizePartnerRef(input.ref);
  if (!safeRef || !isRegisteredPartnerRef(safeRef)) return false;
  const bucket = getOrCreateWritableBucket(safeRef);
  bucket.ctaClickVisitors.add(input.visitorKey.slice(0, 64));
  flushBucketToDisk(safeRef, bucket);
  return true;
}

export function getCohortReportSummary(rawRef: string): CohortReportSummary {
  const safeRef = normalizePartnerRef(rawRef) ?? "public";
  // Read-only: never inserts empty buckets into memoryCohorts on unauthenticated GET/SSR
  const bucket = memoryCohorts.get(safeRef) ?? (isRegisteredPartnerRef(safeRef) ? parseBucketFromDisk(safeRef) : null);
  if (!bucket) {
    return { ref: safeRef, uniqueVisitors: 0, completedVisitors: 0, totalAttempts: 0, ctaClicks: 0, questionStats: [] };
  }
  let totalAttempts = 0;
  const questionStats: CohortQuestionStat[] = [];
  for (const [challengeId, q] of bucket.questions) {
    totalAttempts += q.attempts;
    let topWrongStep: number | null = null;
    let maxCnt = 0;
    for (const [stepIdx, cnt] of q.wrongStepCounts) {
      if (cnt > maxCnt) { maxCnt = cnt; topWrongStep = stepIdx; }
    }
    questionStats.push({
      challengeId,
      topic: challenges.find(c => c.id === challengeId)?.topic ?? challengeId,
      attempts: q.attempts,
      trappedCount: q.trappedCount,
      trapRatePct: q.attempts > 0 ? Math.round((q.trappedCount / q.attempts) * 100) : 0,
      topWrongStep,
    });
  }
  questionStats.sort((a, b) => b.trapRatePct - a.trapRatePct || b.attempts - a.attempts);
  const packs = Object.values(TRY_GAUNTLET_PACKS);
  const completedVisitors = [...bucket.answered.values()].filter(ids =>
    packs.some(pack => pack.challengeIds.every(id => ids.has(id)))).length;
  return { ref: safeRef, uniqueVisitors: bucket.visitors.size, completedVisitors, totalAttempts, ctaClicks: bucket.ctaClickVisitors.size, questionStats };
}

// Internal count only. Leading underscores keep the storage key outside the public ref grammar.
type Stage = "opened" | "submitted" | "completed" | "imported" | "registeredPage" | "registered" | "activated" | "paywall" | "paid" | "bonus";
const funnelKey = "__try_funnel_v1";
const workspaceKey = (id: string) => crypto.createHash("sha256").update("workspace:" + id).digest("hex");
export function countTryStage(stage: Stage, identity: string) {
  const bucket = getOrCreateWritableBucket(funnelKey);
  const account = ["registered", "activated", "paywall", "paid", "bonus"].includes(stage);
  const key = account ? workspaceKey(identity) : crypto.createHash("sha256").update("visitor:" + identity).digest("hex");
  const stages = bucket.answered.get(key) ?? new Set<string>();
  stages.add(stage);
  if (stage === "submitted" || stage === "imported") stages.add("started");
  if (stage === "completed" || stage === "imported") stages.add("finishedOrImported");
  if (stage === "paid" && stages.has("paywall")) stages.add("paidAfterWall");
  if ((stage === "paid" || stage === "bonus") && stages.has("paywall")) stages.add("unlockedAfterWall");
  bucket.visitors.add(key);
  bucket.answered.set(key, stages);
  const stat = bucket.questions.get(stage) ?? { attempts: 0, trappedCount: 0, wrongStepCounts: new Map<number, number>() };
  stat.attempts++;
  bucket.questions.set(stage, stat);
  flushBucketToDisk(funnelKey, bucket);
}

// Count a learner once per unsupported family. Don't retain prompts, file names or answers.
export function recordCoverageGaps(workspaceId: string, items: readonly Pick<PublicCompiledExamItem, "interactionKind" | "oracleFamily" | "freeProof" | "variantStatus">[]) {
  const bucket = getOrCreateWritableBucket(funnelKey);
  // The handout service has verified this session. Open registration does not issue a pass.
  const key = workspaceKey(workspaceId);
  const stages = bucket.answered.get(key) ?? new Set<string>();
  if (!stages.has("importer")) {
    if ([...bucket.answered.values()].filter(row => row.has("importer")).length >= 50) return;
    stages.add("importer");
    bucket.visitors.add(key);
    bucket.answered.set(key, stages);
  }
  for (const item of items) {
    if (item.interactionKind !== "self_check" || item.variantStatus === "conflict") continue;
    stages.add("selfCheck:" + (item.oracleFamily ?? (item.freeProof ? "proof" : "unclassified")));
  }
  flushBucketToDisk(funnelKey, bucket);
}

export function getTryFunnelSummary() {
  const bucket = getOrCreateWritableBucket(funnelKey);
  const distinct: Record<string, number> = {};
  for (const stages of bucket.answered.values()) {
    for (const stage of stages) distinct[stage] = (distinct[stage] ?? 0) + 1;
  }
  const topGaps = (distinct.importer ?? 0) < 50 ? null : Object.entries(distinct)
    .filter(([name]) => name.startsWith("selfCheck:") && name !== "selfCheck:unclassified")
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, 5);
  return { distinct, topGaps, events: Object.fromEntries([...bucket.questions].map(([stage, q]) => [stage, q.attempts])) };
}

export function resetCohortStoreForTests(): void {
  memoryCohorts.clear();
}
