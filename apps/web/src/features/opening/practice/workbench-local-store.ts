"use client";

import type {
  Cs408PageOutcome,
  Cs408TcpClaim,
  WorkbenchAssistKind,
  WorkbenchDraftMode,
  WorkbenchSubject,
} from "./workbench-contract";
import { ASSIST_LOCK_TTL_MS } from "./workbench-identity";
import { handoutStorageKey } from "./math1/handout-client";

export const WORKBENCH_LOOP_STORAGE_KEY = "aistudy.workbench.loop.v1";
const MAX_MASTERY_RECORDS = 1000;
const MAX_COMPLETED_RETEST_HOOKS = 16;
const MAX_STORAGE_CHARS = 512_000;

function retainRetestHooks(hooks: readonly PersistedRetestHook[]): PersistedRetestHook[] {
  // Active work shares the overall storage budget. Only completed history can expire.
  const active = hooks
    .filter((h) => h.completedAt === undefined)
    .sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt);
  const completed = hooks
    .filter((h) => h.completedAt !== undefined)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0) || b.createdAt - a.createdAt)
    .slice(0, MAX_COMPLETED_RETEST_HOOKS);
  return [...active, ...completed];
}

export function getLocalDayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export type PersistedReviewCard = Readonly<{
  id: string;
  sourceSubject: WorkbenchSubject;
  sourceProblemId?: string;
  prompt: string;
  math: string;
  stackedFrac?: Readonly<{ approach: string; num: string; den: string }>;
  options: readonly Readonly<{ id: string; text: string; ok?: boolean; unsure?: boolean }>[];
  explain: string;
  fromWorkbenchMistake?: boolean;
}>;

export type PersistedMasteryEntry = Readonly<{
  subject: WorkbenchSubject;
  mark: "●" | "○";
  assistKind?: WorkbenchAssistKind;
  updatedAt: number;
}>;

export const RETEST_HOOK_COOLDOWN_MS = 48 * 3600_000;
export { ASSIST_LOCK_TTL_MS };

/** 48h closed-book closing hook scheduled atomically on HTTP 200 when a learner peeks a general theorem (`○ 查阅`). */
export type PersistedRetestHook = Readonly<{
  id: string;
  originalProblemId: string;
  followUpProblemId: string;
  /** Original variant whose hint or correction was seen before the scheduled return. */
  reviewedBeforeDue?: string;
  subject: WorkbenchSubject;
  nodeId: string;
  conceptTitle: string;
  createdDayKey: string;
  createdAt: number;
  dueAt: number;
  assistKind?: WorkbenchAssistKind;
  errorSignature?: string;
  completedAt?: number;
  completedBySubmissionId?: string;
}>;

/** Prevents refreshing or reopening the SAME problem within 24h from laundering ○ back to ●. */
export type ActiveAssistLock = Readonly<{
  problemId: string;
  assistKind: WorkbenchAssistKind;
  lockedAt: number;
}>;

export type PersistedDraftSnapshot = Readonly<{
  problemId: string;
  subject: WorkbenchSubject;
  draftMode: WorkbenchDraftMode;
  typedSteps: readonly string[];
  limitValue: string;
  cs408Claims: readonly Cs408PageOutcome[];
  cs408TcpClaims?: readonly Cs408TcpClaim[];
  // The same draft is still a correction after the question's 24 h lock expires.
  practiceOnly?: true;
  photoTranscription?: true;
  updatedAt: number;
}>;

export type WorkbenchLoopState = Readonly<{
  v: 1;
  dailyCap: number;
  reviewDayKey: string;
  reviewedTodayIds: readonly string[];
  masteryByProblem: Readonly<Record<string, PersistedMasteryEntry>>;
  reviewQueue: readonly PersistedReviewCard[];
  completedReviewIds: readonly string[];
  draftSnapshot: PersistedDraftSnapshot | null;
  courseDraftSnapshots?: Readonly<Partial<Record<"math" | "cs408", PersistedDraftSnapshot>>>;
  retestHooks?: readonly PersistedRetestHook[];
  activeAssistLockByProblem?: Readonly<Record<string, ActiveAssistLock>>;
}>;

export const DEFAULT_LIGHT_REVIEW_CARDS: readonly PersistedReviewCard[] = [
  {
    id: "seed-lf1-punctured",
    sourceSubject: "math_lf1",
    sourceProblemId: "lf1_3_2",
    prompt: "以下哪一步变形在 x → 3 的去心邻域内成立？",
    math: "lim (x→3) (x² − x − 6) / (x − 3)",
    stackedFrac: { approach: "x → 3", num: "x² − x − 6", den: "x − 3" },
    options: [
      { id: "a", text: "约去 (x − 3) 得 x + 2（保留 x ≠ 3）", ok: true },
      { id: "b", text: "直接代入 x = 3 得 0/0 = 0", ok: false },
      { id: "c", text: "记不清了", unsure: true },
    ],
    explain: "在去心邻域 x ≠ 3 里，x − 3 ≠ 0 可以合法约分得 x + 2；0/0 是未定式，不能直接等于 0。",
  },
  {
    id: "seed-lf2-lhopital",
    sourceSubject: "math_lf2",
    sourceProblemId: "lf2_trap_0",
    prompt: "求 lim (x→0) (1 + 2x) / (2 + x)，第一步该怎么做？",
    math: "(1 + 2x) / (2 + x)  当 x → 0",
    options: [
      { id: "a", text: "先直接代入 x = 0，发现不是 0/0，结果就是 1/2", ok: true },
      { id: "b", text: "分子分母都可导，直接用洛必达法则求导得 2", ok: false },
      { id: "c", text: "记不清了", unsure: true },
    ],
    explain: "洛必达法则必须先满足 0/0 或 ∞/∞ 型；这题分子趋近 1、分母趋近 2，直接代入就是 1/2。",
  },
  {
    id: "seed-408-tlb",
    sourceSubject: "cs408_pages",
    prompt: "408 页式虚存：快表初始为空，第一次读取已映射的合法虚页号 VPN=1，会发生什么？",
    math: "快表初始为空 · 页表已有 VPN=1 → Frame=5",
    options: [
      { id: "a", text: "快表未命中 → 查页表（walk）→ 把 VPN=1 填入快表", ok: true },
      { id: "b", text: "页表里已有映射，所以直接快表命中（hit）", ok: false },
      { id: "c", text: "记不清了", unsure: true },
    ],
    explain: "页表有映射只说明不会缺页；首次访问仍须先查页表（walk），再把表项填入快表。",
  },
];

export function createInitialLoopState(dayKey = "1970-01-01"): WorkbenchLoopState {
  return {
    v: 1,
    dailyCap: 3,
    reviewDayKey: dayKey,
    reviewedTodayIds: [],
    masteryByProblem: {},
    reviewQueue: [...DEFAULT_LIGHT_REVIEW_CARDS],
    completedReviewIds: [],
    draftSnapshot: null,
    courseDraftSnapshots: {},
    retestHooks: [],
    activeAssistLockByProblem: {},
  };
}

function isValidSubject(v: unknown): v is WorkbenchSubject {
  return v === "math_lf1" || v === "math_lf2" || v === "math_lf3" || v === "cs408_pages" || v === "cs408_tcp";
}

function isValidDraftMode(v: unknown): v is WorkbenchDraftMode {
  return v === "paper" || v === "typed" || v === "fallback" || v === "ipad_ink";
}

function isValidClaim(v: unknown): v is Cs408PageOutcome {
  return v === "mapped" || v === "unmapped" || v === "walk" || v === "hit" || v === "fault";
}

function isValidTcpClaim(v: unknown): v is Cs408TcpClaim {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.cwnd === "number" &&
    Number.isSafeInteger(o.cwnd) &&
    o.cwnd >= 1 &&
    o.cwnd <= 65535 &&
    typeof o.ssthresh === "number" &&
    Number.isSafeInteger(o.ssthresh) &&
    o.ssthresh >= 2 &&
    o.ssthresh <= 65535 &&
    typeof o.recovery === "boolean"
  );
}

function sanitizeCard(raw: unknown): PersistedReviewCard | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id || !isValidSubject(r.sourceSubject)) return null;
  if (typeof r.prompt !== "string" || typeof r.math !== "string" || typeof r.explain !== "string") return null;
  if (!Array.isArray(r.options) || r.options.length < 2 || r.options.length > 4) return null;
  const options: Array<{ id: string; text: string; ok?: boolean; unsure?: boolean }> = [];
  for (const o of r.options) {
    if (!o || typeof o !== "object") return null;
    const item = o as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.text !== "string") return null;
    options.push({
      id: item.id,
      text: item.text,
      ok: item.ok === true ? true : undefined,
      unsure: item.unsure === true ? true : undefined,
    });
  }
  let stackedFrac: PersistedReviewCard["stackedFrac"];
  if (r.stackedFrac && typeof r.stackedFrac === "object") {
    const sf = r.stackedFrac as Record<string, unknown>;
    if (typeof sf.approach === "string" && typeof sf.num === "string" && typeof sf.den === "string") {
      stackedFrac = { approach: sf.approach, num: sf.num, den: sf.den };
    }
  }
  return {
    id: r.id.slice(0, 80),
    sourceSubject: r.sourceSubject,
    sourceProblemId: typeof r.sourceProblemId === "string" ? r.sourceProblemId.slice(0, 64) : undefined,
    prompt: r.prompt.slice(0, 240),
    math: r.math.slice(0, 200),
    stackedFrac,
    options,
    explain: r.explain.slice(0, 320),
    fromWorkbenchMistake: r.fromWorkbenchMistake === true,
  };
}

/** Trust-boundary load from localStorage: silently falls back to clean defaults on corrupt JSON. */
export function loadWorkbenchLoopState(todayKey = getLocalDayKey()): WorkbenchLoopState {
  if (typeof window === "undefined") return createInitialLoopState(todayKey);
  try {
    const raw = window.localStorage.getItem(handoutStorageKey(WORKBENCH_LOOP_STORAGE_KEY));
    if (!raw || raw.length > MAX_STORAGE_CHARS) return createInitialLoopState(todayKey);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || parsed.v !== 1) return createInitialLoopState(todayKey);

    const dailyCap =
      typeof parsed.dailyCap === "number" && (parsed.dailyCap === 2 || parsed.dailyCap === 3 || parsed.dailyCap === 5)
        ? parsed.dailyCap
        : 3;

    // Dot Wave 8 P1 #3: Persist daily review count per local calendar day (resets automatically at midnight).
    const storedDayKey = typeof parsed.reviewDayKey === "string" ? parsed.reviewDayKey : "";
    const reviewedTodayIds =
      storedDayKey === todayKey && Array.isArray(parsed.reviewedTodayIds)
        ? [...new Set(parsed.reviewedTodayIds.filter((id): id is string => typeof id === "string"))].slice(0, 32)
        : [];

    // Dot Wave 8 P1 #5: Read & write share the exact same MAX_MASTERY_RECORDS (1000) retention contract; block prototype keys.
    const masteryByProblem: Record<string, PersistedMasteryEntry> = Object.create(null) as Record<string, PersistedMasteryEntry>;
    if (parsed.masteryByProblem && typeof parsed.masteryByProblem === "object") {
      for (const [pid, val] of Object.entries(parsed.masteryByProblem as Record<string, unknown>).slice(0, MAX_MASTERY_RECORDS)) {
        if (!val || typeof val !== "object" || pid === "__proto__" || pid === "constructor" || pid === "prototype") continue;
        const entry = val as Record<string, unknown>;
        if (isValidSubject(entry.subject) && (entry.mark === "●" || entry.mark === "○") && typeof entry.updatedAt === "number") {
          const assistKind: WorkbenchAssistKind | undefined =
            entry.assistKind === "formula_lookup" || entry.assistKind === "hint" || entry.assistKind === "none"
              ? entry.assistKind
              : undefined;
          masteryByProblem[pid.slice(0, 64)] = {
            subject: entry.subject,
            mark: entry.mark,
            ...(assistKind ? { assistKind } : {}),
            updatedAt: entry.updatedAt,
          };
        }
      }
    }

    const rawQueue = Array.isArray(parsed.reviewQueue) ? parsed.reviewQueue : [];
    const sanitizedQueue = rawQueue.map(sanitizeCard).filter((c): c is PersistedReviewCard => c !== null).slice(0, 24);
    const reviewQueue = sanitizedQueue.length > 0 ? sanitizedQueue : [...DEFAULT_LIGHT_REVIEW_CARDS];

    const completedReviewIds = Array.isArray(parsed.completedReviewIds)
      ? parsed.completedReviewIds.filter((id): id is string => typeof id === "string").slice(0, 64)
      : [];

    const sanitizeDraft = (rawDraft: unknown): PersistedDraftSnapshot | null => {
      if (!rawDraft || typeof rawDraft !== "object") return null;
      const d = rawDraft as Record<string, unknown>;
      if (
        typeof d.problemId === "string" &&
        d.problemId.length > 0 &&
        isValidSubject(d.subject) &&
        isValidDraftMode(d.draftMode) &&
        Array.isArray(d.typedSteps) &&
        d.typedSteps.every(s => typeof s === "string") &&
        typeof d.limitValue === "string" &&
        Array.isArray(d.cs408Claims) &&
        d.cs408Claims.every(isValidClaim) &&
        typeof d.updatedAt === "number"
      ) {
        return {
          problemId: d.problemId.slice(0, 64),
          subject: d.subject,
          draftMode: d.draftMode,
          typedSteps: d.typedSteps.slice(0, 16).map(s => s.slice(0, 240)),
          limitValue: d.limitValue.slice(0, 64),
          cs408Claims: d.cs408Claims.slice(0, 12),
          cs408TcpClaims:
            Array.isArray(d.cs408TcpClaims) && d.cs408TcpClaims.every(isValidTcpClaim)
              ? d.cs408TcpClaims.slice(0, 12)
              : undefined,
          practiceOnly: d.practiceOnly === true || d.photoTranscription === true ? true : undefined,
          photoTranscription: d.photoTranscription === true ? true : undefined,
          updatedAt: d.updatedAt,
        };
      }
      return null;
    };

    const draftSnapshot = sanitizeDraft(parsed.draftSnapshot);
    const courseDraftSnapshots: Partial<Record<"math" | "cs408", PersistedDraftSnapshot>> = {};
    if (parsed.courseDraftSnapshots && typeof parsed.courseDraftSnapshots === "object") {
      const rawMap = parsed.courseDraftSnapshots as Record<string, unknown>;
      const mathSnap = sanitizeDraft(rawMap.math);
      const cs408Snap = sanitizeDraft(rawMap.cs408);
      if (mathSnap) courseDraftSnapshots.math = mathSnap;
      if (cs408Snap) courseDraftSnapshots.cs408 = cs408Snap;
    } else if (draftSnapshot) {
      const cid =
        draftSnapshot.subject === "cs408_pages" || draftSnapshot.subject === "cs408_tcp"
          ? "cs408"
          : "math";
      courseDraftSnapshots[cid] = draftSnapshot;
    }

    const retestHooks: PersistedRetestHook[] = [];
    if (Array.isArray(parsed.retestHooks)) {
      for (const rawHook of parsed.retestHooks) {
        if (!rawHook || typeof rawHook !== "object") continue;
        const h = rawHook as Record<string, unknown>;
        if (
          typeof h.id === "string" &&
          typeof h.originalProblemId === "string" &&
          typeof h.followUpProblemId === "string" &&
          isValidSubject(h.subject) &&
          typeof h.nodeId === "string" &&
          typeof h.conceptTitle === "string" &&
          typeof h.createdDayKey === "string" &&
          typeof h.createdAt === "number"
        ) {
          const dueAt =
            typeof h.dueAt === "number" && Number.isFinite(h.dueAt)
              ? h.dueAt
              : h.createdAt + RETEST_HOOK_COOLDOWN_MS;
          const assistKind: WorkbenchAssistKind | undefined =
            h.assistKind === "formula_lookup" || h.assistKind === "hint" || h.assistKind === "none"
              ? h.assistKind
              : undefined;
          retestHooks.push({
            id: h.id.slice(0, 80),
            originalProblemId: h.originalProblemId.slice(0, 64),
            followUpProblemId: h.followUpProblemId.slice(0, 64),
            ...(typeof h.reviewedBeforeDue === "string" ? { reviewedBeforeDue: h.reviewedBeforeDue.slice(0, 64) } : {}),
            subject: h.subject,
            nodeId: h.nodeId.slice(0, 80),
            conceptTitle: h.conceptTitle.slice(0, 100),
            createdDayKey: h.createdDayKey.slice(0, 16),
            createdAt: h.createdAt,
            dueAt,
            ...(assistKind ? { assistKind } : {}),
            ...(typeof h.errorSignature === "string" ? { errorSignature: h.errorSignature.slice(0, 80) } : {}),
            ...(typeof h.completedAt === "number" && Number.isFinite(h.completedAt) ? { completedAt: h.completedAt } : {}),
            ...(typeof h.completedBySubmissionId === "string"
              ? { completedBySubmissionId: h.completedBySubmissionId.slice(0, 128) }
              : {}),
          });
        }
      }
    }

    const activeAssistLockByProblem: Record<string, ActiveAssistLock> = Object.create(null) as Record<string, ActiveAssistLock>;
    const nowMs = Date.now();
    if (parsed.activeAssistLockByProblem && typeof parsed.activeAssistLockByProblem === "object") {
      for (const [pid, rawLock] of Object.entries(parsed.activeAssistLockByProblem as Record<string, unknown>).slice(0, 48)) {
        if (!rawLock || typeof rawLock !== "object" || pid === "__proto__" || pid === "constructor" || pid === "prototype") continue;
        const lk = rawLock as Record<string, unknown>;
        if (
          typeof lk.lockedAt === "number" &&
          nowMs - lk.lockedAt <= ASSIST_LOCK_TTL_MS &&
          (lk.assistKind === "formula_lookup" || lk.assistKind === "hint")
        ) {
          const safePid = pid.slice(0, 64);
          activeAssistLockByProblem[safePid] = {
            problemId: safePid,
            assistKind: lk.assistKind,
            lockedAt: lk.lockedAt,
          };
        }
      }
    }

    return {
      v: 1,
      dailyCap,
      reviewDayKey: todayKey,
      reviewedTodayIds,
      masteryByProblem: { ...masteryByProblem },
      reviewQueue,
      completedReviewIds,
      draftSnapshot,
      courseDraftSnapshots,
      retestHooks: retainRetestHooks(retestHooks),
      activeAssistLockByProblem: { ...activeAssistLockByProblem },
    };
  } catch {
    return createInitialLoopState(todayKey);
  }
}

// A tab left open before a hint or a change of variant must not revive an older booking.
export function currentRetestHooks(state: WorkbenchLoopState, disk = loadWorkbenchLoopState(state.reviewDayKey)) {
  const byId = new Map<string, PersistedRetestHook>();
  for (const h of [...(disk.retestHooks ?? []), ...(state.retestHooks ?? [])]) {
    const saved = byId.get(h.id);
    if (saved && saved.createdAt > h.createdAt) continue;
    if (saved?.createdAt === h.createdAt) {
      if (saved.completedAt !== undefined) continue;
      if (saved.reviewedBeforeDue && !h.reviewedBeforeDue) continue;
      if (saved.reviewedBeforeDue && saved.followUpProblemId !== saved.reviewedBeforeDue &&
          saved.followUpProblemId !== h.followUpProblemId) continue;
    }
    byId.set(h.id, h);
  }
  return retainRetestHooks([...byId.values()]);
}

export function saveWorkbenchLoopState(
  state: WorkbenchLoopState,
  options: { preserveExplicitReset?: boolean } = {},
): boolean {
  if (typeof window === "undefined") return false;
  try {
    // Dot Wave 8 R2 P1 #1/#2: Merge same-day completions & mastery with disk so two open tabs
    // never clobber each other's daily quota or ● records, and enforce shared MAX_STORAGE_CHARS budget.
    let toWrite = state;
    if (!options.preserveExplicitReset) {
      const disk = loadWorkbenchLoopState(state.reviewDayKey);
      const mergedMastery: Record<string, PersistedMasteryEntry> = { ...disk.masteryByProblem };
      for (const [pid, entry] of Object.entries(state.masteryByProblem)) {
        const prev = Object.prototype.hasOwnProperty.call(mergedMastery, pid) ? mergedMastery[pid] : undefined;
        const mark: "●" | "○" = prev?.mark === "●" || entry.mark === "●" ? "●" : "○";
        const mergedAssist: WorkbenchAssistKind | undefined =
          mark === "●" ? "none" : (entry.assistKind ?? prev?.assistKind);
        mergedMastery[pid] = {
          subject: entry.subject,
          mark,
          ...(mergedAssist ? { assistKind: mergedAssist } : {}),
          updatedAt: Math.max(prev?.updatedAt ?? 0, entry.updatedAt),
        };
      }
      const masteryEntries = Object.entries(mergedMastery);
      if (masteryEntries.length > MAX_MASTERY_RECORDS) {
        masteryEntries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
        masteryEntries.length = MAX_MASTERY_RECORDS;
      }
      const sameDayDiskToday = disk.reviewDayKey === state.reviewDayKey ? disk.reviewedTodayIds : [];
      const mergedToday = [...new Set([...sameDayDiskToday, ...state.reviewedTodayIds])].slice(-32);
      const mergedLocks: Record<string, ActiveAssistLock> = {
        ...(disk.activeAssistLockByProblem ?? {}),
        ...(state.activeAssistLockByProblem ?? {}),
      };
      const prioritizedHooks = currentRetestHooks(state, disk);
      toWrite = {
        ...state,
        reviewedTodayIds: mergedToday,
        masteryByProblem: Object.fromEntries(masteryEntries),
        retestHooks: prioritizedHooks,
        activeAssistLockByProblem: mergedLocks,
      };
    }
    let serialized = JSON.stringify(toWrite);
    if (serialized.length > MAX_STORAGE_CHARS) {
      // Never drop mastery/review progress because of an oversized draft; drop draftSnapshot first.
      serialized = JSON.stringify({ ...toWrite, draftSnapshot: null, courseDraftSnapshots: {} });
      if (serialized.length > MAX_STORAGE_CHARS) return false;
    }
    window.localStorage.setItem(handoutStorageKey(WORKBENCH_LOOP_STORAGE_KEY), serialized);
    return true;
  } catch {
    return false;
  }
}

/** Preserve the best mark, but settle retests using only the current independent attempt. */
export function recordMasteryResult(
  state: WorkbenchLoopState,
  problemId: string,
  subject: WorkbenchSubject,
  mark: "●" | "○",
  assistKind?: WorkbenchAssistKind,
  nowMs = Date.now(),
  fastForward48h = false,
  submissionId?: string,
): WorkbenchLoopState {
  const safeId = problemId.slice(0, 64);
  if (!safeId || safeId === "__proto__" || safeId === "constructor" || safeId === "prototype") return state;
  const existing = Object.prototype.hasOwnProperty.call(state.masteryByProblem, safeId)
    ? state.masteryByProblem[safeId]
    : undefined;
  const nextMark: "●" | "○" = existing?.mark === "●" ? "●" : mark;
  const nextAssist: WorkbenchAssistKind | undefined = nextMark === "●" ? "none" : (assistKind ?? existing?.assistKind);
  const hooks = state.retestHooks ?? [];
  if (submissionId && hooks.some(h => h.completedBySubmissionId === submissionId)) {
    return state;
  }

  let target: PersistedRetestHook | undefined;
  if (mark === "●" && (!assistKind || assistKind === "none")) {
    for (const hook of hooks) {
      if (hook.completedAt !== undefined || hook.subject !== subject || hook.followUpProblemId !== safeId) continue;
      if (hook.reviewedBeforeDue === safeId) continue;
      if (!fastForward48h && hook.dueAt > nowMs) continue;
      if (!target || hook.dueAt < target.dueAt || (hook.dueAt === target.dueAt && hook.createdAt < target.createdAt)) {
        target = hook;
      }
    }
  }
  const nextMastery: Record<string, PersistedMasteryEntry> = {
    ...state.masteryByProblem,
    [safeId]: {
      subject,
      mark: nextMark,
      ...(nextAssist ? { assistKind: nextAssist } : {}),
      updatedAt: nowMs,
    },
  };
  if (
    target &&
    target.originalProblemId &&
    target.originalProblemId !== "__proto__" &&
    target.originalProblemId !== "constructor" &&
    target.originalProblemId !== "prototype"
  ) {
    const origPrev = Object.prototype.hasOwnProperty.call(state.masteryByProblem, target.originalProblemId)
      ? state.masteryByProblem[target.originalProblemId]
      : undefined;
    if (origPrev && origPrev.subject === target.subject && origPrev.mark === "○") {
      nextMastery[target.originalProblemId] = {
        subject: target.subject,
        mark: "●",
        assistKind: "none",
        updatedAt: nowMs,
      };
    }
  }
  const entries = Object.entries(nextMastery);
  if (entries.length > MAX_MASTERY_RECORDS) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    entries.length = MAX_MASTERY_RECORDS;
  }
  const nextHooks = target
    ? hooks.map(h => h === target ? { ...h, completedAt: nowMs, completedBySubmissionId: submissionId } : h)
    : hooks;
  return {
    ...state,
    masteryByProblem: Object.fromEntries(entries),
    retestHooks: nextHooks,
  };
}

export function markReviewedDraft(state: WorkbenchLoopState, problemId: string, helpAt?: number): WorkbenchLoopState {
  let next = state;
  if (helpAt !== undefined && state.retestHooks?.some(h => h.followUpProblemId === problemId && h.dueAt > helpAt && !h.completedAt)) {
    const retestHooks = state.retestHooks.map(h =>
      h.followUpProblemId === problemId && h.dueAt > helpAt && !h.completedAt ? { ...h, reviewedBeforeDue: problemId } : h,
    );
    next = { ...next, retestHooks };
  }
  if (state.draftSnapshot?.problemId === problemId && !state.draftSnapshot.practiceOnly) {
    next = { ...next, draftSnapshot: { ...state.draftSnapshot, practiceOnly: true } };
  }
  for (const course of ["math", "cs408"] as const) {
    const draft = state.courseDraftSnapshots?.[course];
    if (draft?.problemId === problemId && !draft.practiceOnly) {
      next = { ...next, courseDraftSnapshots: { ...next.courseDraftSnapshots, [course]: { ...draft, practiceOnly: true } } };
    }
  }
  return next;
}

/** A fresh draft becomes eligible again after 24 h. An assisted draft remains a correction. */
export function recordActiveAssistLock(
  state: WorkbenchLoopState,
  problemId: string,
  assistKind: Extract<WorkbenchAssistKind, "formula_lookup" | "hint">,
  nowMs = Date.now(),
): WorkbenchLoopState {
  const safeId = problemId.slice(0, 64);
  if (!safeId || safeId === "__proto__" || safeId === "constructor" || safeId === "prototype") return state;
  const existing = state.activeAssistLockByProblem?.[safeId];
  const nextKind = existing?.assistKind === "hint" ? "hint" : assistKind;
  return {
    ...markReviewedDraft(state, safeId, nowMs),
    activeAssistLockByProblem: {
      ...(state.activeAssistLockByProblem ?? {}),
      [safeId]: { problemId: safeId, assistKind: nextKind, lockedAt: nowMs },
    },
  };
}

export function hasActiveAssistLock(state: WorkbenchLoopState, problemId: string, nowMs = Date.now()): ActiveAssistLock | null {
  const lk = state.activeAssistLockByProblem?.[problemId];
  if (!lk) return null;
  if (nowMs - lk.lockedAt > ASSIST_LOCK_TTL_MS) return null;
  return lk;
}

/** A lookup, a mistake and a later correction share the first scheduled return. */
export function enqueueRetestHookFromLookup(
  state: WorkbenchLoopState,
  input: {
    originalProblemId: string;
    followUpProblemId: string;
    subject: WorkbenchSubject;
    nodeId: string;
    conceptTitle: string;
    dueAtMs?: number;
    assistKind?: WorkbenchAssistKind;
    errorSignature?: string;
    todayKey?: string;
    nowMs?: number;
  },
): WorkbenchLoopState {
  const now = input.nowMs ?? Date.now();
  const dayKey = input.todayKey ?? getLocalDayKey(new Date(now));
  const hookId = `hook-${input.subject}-${input.originalProblemId}`;
  const hooks = state.retestHooks ?? [];
  const existing = hooks.find(h => h.id === hookId);
  if (existing && (existing.completedAt === undefined || existing.completedAt >= now)) return state;
  const prev = hooks.filter(h => h.id !== hookId);
  const nextHook: PersistedRetestHook = {
    id: hookId,
    originalProblemId: input.originalProblemId.slice(0, 64),
    followUpProblemId: input.followUpProblemId.slice(0, 64),
    subject: input.subject,
    nodeId: input.nodeId.slice(0, 80),
    conceptTitle: input.conceptTitle.slice(0, 100),
    createdDayKey: dayKey,
    createdAt: now,
    dueAt: input.dueAtMs ?? now + RETEST_HOOK_COOLDOWN_MS,
    assistKind: input.assistKind ?? "formula_lookup",
    ...(input.errorSignature ? { errorSignature: input.errorSignature.slice(0, 80) } : {}),
  };
  return {
    ...state,
    retestHooks: retainRetestHooks([nextHook, ...prev]),
  };
}

export function getDueRetestHooks(
  state: WorkbenchLoopState,
  nowMs = Date.now(),
  fastForward48h = false,
): readonly PersistedRetestHook[] {
  return (state.retestHooks ?? []).filter(
    h => !h.completedAt && (fastForward48h || h.dueAt <= nowMs),
  );
}

export function getCoolingRetestHooks(
  state: WorkbenchLoopState,
  nowMs = Date.now(),
  fastForward48h = false,
): readonly PersistedRetestHook[] {
  if (fastForward48h) return [];
  return (state.retestHooks ?? []).filter(h => !h.completedAt && h.dueAt > nowMs);
}

/**
 * Builds a zero-answer-leak strategy recognition review card when a learner hits a real error
 * or finishes as ○ in the workbench, then puts it at the front of their Gentle Review queue.
 */
export function enqueueReviewFromWorkbench(
  state: WorkbenchLoopState,
  input: {
    problemId: string;
    subject: WorkbenchSubject;
    approachPoint?: number;
    numeratorPretty?: string;
    denominatorPretty?: string;
  },
): WorkbenchLoopState {
  const cardId = `wb-${input.problemId}`;
  const hasMath =
    typeof input.approachPoint === "number" &&
    Boolean(input.numeratorPretty) &&
    Boolean(input.denominatorPretty);
  const mathStr = hasMath
    ? `lim (x→${input.approachPoint}) (${input.numeratorPretty}) / (${input.denominatorPretty})`
    : "快表初始为空 · 页表已有 VPN=1 → Frame=5";
  const stackedFrac = hasMath
    ? {
        approach: `x → ${input.approachPoint}`,
        num: input.numeratorPretty!,
        den: input.denominatorPretty!,
      }
    : undefined;

  let card: PersistedReviewCard;
  if (input.subject === "math_lf3") {
    card = {
      id: cardId,
      sourceSubject: "math_lf3",
      sourceProblemId: input.problemId,
      prompt: "刚才卡住的根式 0/0 极限：第一步怎么有理化最稳妥？",
      math: mathStr,
      stackedFrac,
      options: [
        { id: "a", text: "分子分母同时乘上分子的共轭因式 (√(...) + c)", ok: true },
        { id: "b", text: "只在分子用平方差去掉根号，分母保持原样", ok: false },
        { id: "c", text: "记不清了", unsure: true },
      ],
      explain: "分子乘共轭去掉根号的同时，分母必须同步乘上同一个共轭因式，并保留根号内 x 的系数。",
      fromWorkbenchMistake: true,
    };
  } else if (input.subject === "math_lf2") {
    card = {
      id: cardId,
      sourceSubject: "math_lf2",
      sourceProblemId: input.problemId,
      prompt: "刚才练过的分式极限：动笔前第一步先核对什么？",
      math: mathStr,
      stackedFrac,
      options: [
        { id: "a", text: "先把趋近点代入分子分母，确认是不是 0/0 型", ok: true },
        { id: "b", text: "不管是不是 0/0，直接上下求导（洛必达）", ok: false },
        { id: "c", text: "记不清了", unsure: true },
      ],
      explain: "洛必达法则只适用于 0/0 或 ∞/∞ 型；分母不为 0 时直接代入求值，0/0 型再约分或求导。",
      fromWorkbenchMistake: true,
    };
  } else if (input.subject === "cs408_tcp") {
    card = {
      id: cardId,
      sourceSubject: "cs408_tcp",
      sourceProblemId: input.problemId,
      prompt: "刚才练过的 408 TCP 拥塞控制：收到 3 个冗余 ACK 与发生超时重传有何区别？",
      math: "TCP Reno / NewReno · 拥塞窗口 cwnd 与门限 ssthresh",
      options: [
        { id: "a", text: "3 个冗余 ACK 进快恢复（cwnd = ssthresh + 3）；超时重传才把 cwnd 归 1", ok: true },
        { id: "b", text: "两者都会把 cwnd 直接重置为 1 并退出快恢复", ok: false },
        { id: "c", text: "记不清了", unsure: true },
      ],
      explain: "Reno/NewReno 收到 3 个冗余 ACK 触发快重传并进入快恢复（cwnd = ssthresh + 3），只有发生超时重传 RTO 时 cwnd 才降回 1。",
      fromWorkbenchMistake: true,
    };
  } else if (input.subject === "cs408_pages") {
    card = {
      id: cardId,
      sourceSubject: "cs408_pages",
      sourceProblemId: input.problemId,
      prompt: "刚才练过的 408 页表轨迹：快表为空时首次读取已映射虚页会怎样？",
      math: mathStr,
      options: [
        { id: "a", text: "快表未命中 → 查页表（walk）→ 把虚页号填入快表", ok: true },
        { id: "b", text: "页表里已有映射，所以直接快表命中（hit）", ok: false },
        { id: "c", text: "记不清了", unsure: true },
      ],
      explain: "页表有映射只保证不缺页；首次访问必须先查页表（walk）并把表项填入快表，第二次才会 hit。",
      fromWorkbenchMistake: true,
    };
  } else {
    card = {
      id: cardId,
      sourceSubject: "math_lf1",
      sourceProblemId: input.problemId,
      prompt: "刚才卡住的 0/0 分式极限：拆分子约分时最容易错在哪里？",
      math: mathStr,
      stackedFrac,
      options: [
        { id: "a", text: "拆完分子立刻把两括号乘回去，核对一次项与常数项正负号", ok: true },
        { id: "b", text: "直接代入趋近点，把 0/0 当作 0 处理", ok: false },
        { id: "c", text: "记不清了", unsure: true },
      ],
      explain: "十字相乘后把两个括号乘回去复核正负号，并在去心邻域内约去零因子，就能避开首错。",
      fromWorkbenchMistake: true,
    };
  }

  const deduped = state.reviewQueue.filter(c => c.id !== cardId);
  const nextCompleted = state.completedReviewIds.filter(id => id !== cardId);
  return {
    ...state,
    reviewQueue: [card, ...deduped].slice(0, 12),
    completedReviewIds: nextCompleted,
  };
}

export function markReviewCardCompleted(
  state: WorkbenchLoopState,
  cardId: string,
  todayKey = getLocalDayKey(),
): WorkbenchLoopState {
  const nextCompleted = state.completedReviewIds.includes(cardId)
    ? state.completedReviewIds
    : [...state.completedReviewIds, cardId].slice(-64);
  const baseToday = state.reviewDayKey === todayKey ? state.reviewedTodayIds : [];
  // Dot Wave 8 R2 P1 #3: Count each distinct review completion instance toward today's cap even if re-enqueued same day.
  const instanceToken = `${cardId}@${Date.now()}-${baseToday.length + 1}`;
  const nextToday = [...baseToday, instanceToken].slice(-32);
  return {
    ...state,
    reviewDayKey: todayKey,
    reviewedTodayIds: nextToday,
    completedReviewIds: nextCompleted,
  };
}

export function getReviewedTodayCount(state: WorkbenchLoopState, todayKey = getLocalDayKey()): number {
  return state.reviewDayKey === todayKey ? state.reviewedTodayIds.length : 0;
}

export function getPendingReviewCards(state: WorkbenchLoopState): readonly PersistedReviewCard[] {
  const done = new Set(state.completedReviewIds);
  return state.reviewQueue.filter(c => !done.has(c.id));
}

export function computeChapterTallies(state: WorkbenchLoopState): Readonly<{
  mathSolidDelta: number;
  mathPracticeDelta: number;
  cs408SolidDelta: number;
  cs408PracticeDelta: number;
}> {
  let mathSolidDelta = 0;
  let mathPracticeDelta = 0;
  let cs408SolidDelta = 0;
  let cs408PracticeDelta = 0;
  // The ledger keeps both the original id and its retest lookup key. Count that exercise once.
  for (const [id, entry] of Object.entries(state.masteryByProblem)) {
    const original = id.replace(/^(lhopital|page_bits):/, "");
    if (original !== id && state.masteryByProblem[original]?.subject === entry.subject) continue;
    if (entry.subject === "cs408_pages" || entry.subject === "cs408_tcp") {
      if (entry.mark === "●") cs408SolidDelta += 1;
      else cs408PracticeDelta += 1;
    } else {
      if (entry.mark === "●") mathSolidDelta += 1;
      else mathPracticeDelta += 1;
    }
  }
  return { mathSolidDelta, mathPracticeDelta, cs408SolidDelta, cs408PracticeDelta };
}

/** Individual passes remain visible but can't hide an outstanding retest for the whole subject. */
export function computeSubjectMasteryMap(
  state: WorkbenchLoopState,
): Partial<Record<WorkbenchSubject, "solid" | "practiced">> {
  const out: Partial<Record<WorkbenchSubject, "solid" | "practiced">> = {};
  for (const entry of Object.values(state.masteryByProblem)) {
    const next = entry.mark === "●" ? "solid" : "practiced";
    if (out[entry.subject] === "solid") continue;
    out[entry.subject] = next;
  }
  for (const hook of state.retestHooks ?? []) if (!hook.completedAt) out[hook.subject] = "practiced";
  return out;
}

/** Monotonically merges cross-device attempt records (● > ○) into local loop state without clobbering active drafts. */
export function mergeRemoteMasteryIntoLoopState(
  state: WorkbenchLoopState,
  remoteMastery: Readonly<Record<string, Readonly<{ subject: WorkbenchSubject; mark: "●" | "○"; updatedAt: number }>>>,
): WorkbenchLoopState {
  if (!remoteMastery || typeof remoteMastery !== "object") return state;
  let changed = false;
  const merged: Record<string, PersistedMasteryEntry> = { ...state.masteryByProblem };
  for (const [problemId, remote] of Object.entries(remoteMastery)) {
    if (
      !problemId ||
      problemId === "__proto__" ||
      problemId === "constructor" ||
      problemId === "prototype" ||
      !remote ||
      !isValidSubject(remote.subject) ||
      (remote.mark !== "●" && remote.mark !== "○")
    ) {
      continue;
    }
    const existing = Object.prototype.hasOwnProperty.call(merged, problemId) ? merged[problemId] : undefined;
    const promoted: "●" | "○" = existing?.mark === "●" || remote.mark === "●" ? "●" : "○";
    const nextTs = Math.max(existing?.updatedAt ?? 0, Number.isFinite(remote.updatedAt) ? remote.updatedAt : 0);
    if (!existing || existing.mark !== promoted || existing.updatedAt !== nextTs) {
      merged[problemId] = { subject: remote.subject, mark: promoted, updatedAt: nextTs };
      changed = true;
    }
  }
  return changed ? { ...state, masteryByProblem: merged } : state;
}
