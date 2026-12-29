"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Lock, RotateCcw, ShieldAlert, X } from "lucide-react";
import type { CompiledExamPack, PublicCompiledExamItem } from "@aistudy/domain";
import { getVerifiedSessionNamespace } from "../../../auth/session-identity";
import { FreeProof } from "./free-proof";
import { requestedRetest, saveRetestEvent } from "../workbench-identity";
import { fetchHandoutRetests, handoutHeaders, handoutStorageKey, type HandoutCounts, type HandoutRow, type VariantPlan } from "./handout-client";

export type Math1CompiledPackPanelProps = Readonly<{
  locale?: "zh" | "en";
  pack: CompiledExamPack;
  vaultToken: string;
  onClose: () => void;
  initialVariant?: undefined;
  backLabel?: string;
}>;

function validPlan(plan?: VariantPlan): plan is VariantPlan {
  return !!plan && Number.isSafeInteger(plan.dueAt) && plan.dueAt > 0 && plan.dueAt < 8.64e15 && /^[a-f0-9]{64}$/.test(plan.receipt);
}
type Variant = { packId: string; itemId: string; prompt: string; vaultToken: string; round: "now" | "retest";
  practiceFocus?: PublicCompiledExamItem["practiceFocus"] };
type PracticeItem = Pick<PublicCompiledExamItem, "id" | "label" | "prompt" | "capability" | "interactionKind"
  | "hasSealedSpoiler" | "engineLabelZh" | "reasonZh" | "options" | "variantStatus" | "practiceFocus" | "fields" | "freeProof">;

const prompts = {
  motion: [
    ["速度在哪些时刻变号？先标在时间轴上。", "Mark where the velocity changes sign on the time axis."],
    ["试着分别读里程表和地图。哪一个会把折返的路也加进去？", "Compare an odometer with a position marker. Which counts a return trip?"],
  ],
  volume: [
    ["行列式的正负号记录了什么？", "What does the sign of a determinant tell you?"],
    ["把一个盒子翻到镜子里，盒子能装下的水会变成负数吗？", "If you reflect a box, can the amount of water it holds turn negative?"],
  ],
  rowOps: [
    ["给每次行变换单独写一个倍率，先看交换两行。", "Write one factor per row operation, starting with the swap."],
    ["用单位矩阵依次做这几步。哪一步只把平行四边形推斜了？", "Try the operations on the identity matrix. Which one only shears the shape?"],
  ],
  cramer: [
    ["要算 x，常数列应该替换系数矩阵的哪一列？", "For x, which column should the constants replace?"],
    ["把两式相加，哪一项消掉了？用它核对分子、分母的符号。", "Add the equations. Which term disappears? Check the signs of the two determinants."],
  ],
} as const;

type ItemGradeState = Readonly<{
  verified: boolean;
  correct: boolean | null;
  checkedAnswer?: string;
  assisted?: boolean;
  hintStep?: 0 | 1;
  mismatched?: number[];
  retrying?: boolean;
  masteryOutcome: "hollow" | "retry" | "self_check";
  revealedSpoiler: string | null;
  feedbackZh: string;
  variantPlan?: VariantPlan;
}>;

type PersistedPackProgress = Readonly<{
  answers: Record<string, string>;
  assistedMap: Record<string, boolean>;
  grades: Record<string, ItemGradeState>;
  updatedAt: number;
  resume?: { title: string; vaultToken: string };
}>;

const PACK_PROGRESS_KEY = "aistudy.exam_pack.progress.v1";
const MAX_PERSISTED_PACKS = 20;

function progressKey() {
  return handoutStorageKey(PACK_PROGRESS_KEY);
}

function readAllPackProgress(key: string): Record<string, PersistedPackProgress> | null {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, PersistedPackProgress>) : {};
  } catch {
    // An unreadable snapshot must not be replaced with an empty library.
    return null;
  }
}

function loadPackProgress(key: string, packId: string): PersistedPackProgress | null {
  const entry = readAllPackProgress(key)?.[packId];
  if (!entry || typeof entry !== "object") return null;
  return {
    answers: entry.answers && typeof entry.answers === "object" ? entry.answers : {},
    assistedMap: entry.assistedMap && typeof entry.assistedMap === "object" ? entry.assistedMap : {},
    grades: entry.grades && typeof entry.grades === "object" ? entry.grades : {},
    resume: entry.resume,
    updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
  };
}

// A second open copy can be editing a different question. Only contribute local edits.
function edits<T>(before: Record<string, T>, after: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(after).filter(([id, value]) => value !== before[id]));
}

function savePackProgress(key: string, packId: string, patch: PersistedPackProgress): Record<string, ItemGradeState> | null {
  if (typeof window === "undefined" || key !== progressKey()) return null;
  try {
    const all = readAllPackProgress(key);
    if (!all) return null;
    const saved = all[packId];
    const answers = { ...saved?.answers, ...patch.answers };
    // A delayed write can meet an earlier appointment made by the other tab.
    // Keep its complete plan (time and matching receipt) with the new feedback.
    const restored: Record<string, ItemGradeState> = {};
    for (const [id, grade] of Object.entries(patch.grades)) {
      // A grade replaces a previously checked response, never a newer unsubmitted draft.
      const draft = answers[id];
      if (grade.checkedAnswer !== undefined && !grade.retrying && !(id in patch.answers)
        && (draft === undefined || (typeof draft === "string" && draft.trim() === saved?.grades?.[id]?.checkedAnswer))) {
        answers[id] = grade.checkedAnswer;
      }
      // An open copy may have revealed the answer during grading or a failed save.
      // Only an explicit retry starts an attempt without the previous hint.
      if (!grade.assisted && !grade.retrying && savedRetestHint(saved, id)) {
        restored[id] = { ...grade, assisted: true };
      }
      const plan = saved?.grades?.[id]?.variantPlan;
      if (validPlan(plan) && (!validPlan(grade.variantPlan) || (!grade.variantPlan.synced && (plan.synced || plan.dueAt < grade.variantPlan.dueAt)))) {
        restored[id] = { ...(restored[id] ?? grade), variantPlan: plan };
      }
    }
    all[packId] = {
      answers,
      assistedMap: { ...saved?.assistedMap, ...patch.assistedMap },
      grades: { ...saved?.grades, ...patch.grades, ...restored },
      updatedAt: patch.updatedAt,
      resume: patch.resume ?? saved?.resume,
    };
    const entries = Object.entries(all)
      .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
      .slice(0, MAX_PERSISTED_PACKS);
    window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(entries)));
    return restored;
  } catch {
    // Keep edits pending if storage is temporarily unavailable.
    return null;
  }
}

type RetestState = "ready" | "retry" | "assisted" | "complete";

function retestState(grade: ItemGradeState | undefined, usedHint?: boolean): RetestState {
  if (!grade) return "ready";
  if (grade.retrying) return "retry";
  // Older saves have only the checkbox and feedback. A correct answer normally
  // unlocks the reference too, so its presence alone does not imply help.
  if (grade.assisted ?? (usedHint || (!grade.correct && grade.revealedSpoiler))) return "assisted";
  return grade.correct === true ? "complete" : "retry";
}

function savedRetestHint(progress: PersistedPackProgress | null | undefined, id: string) {
  return id.endsWith("-retest")
    && retestState(progress?.grades?.[id], progress?.assistedMap?.[id]) === "assisted";
}

function VariantButtons({ packId, vaultToken, itemId, plan, isEn, onOpen, retest }: {
  packId: string; vaultToken?: string; itemId: string; plan: VariantPlan; isEn: boolean;
  onOpen: (variant: Variant) => void; retest: RetestState;
}) {
  const [key] = useState(progressKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [due, setDue] = useState(() => Date.now() >= plan.dueAt);
  useEffect(() => {
    const remaining = plan.dueAt - Date.now();
    if (remaining <= 0) { setDue(true); return; }
    setDue(false);
    const timer = window.setTimeout(() => setDue(true), remaining);
    return () => window.clearTimeout(timer);
  }, [plan.dueAt]);
  async function open(round: Variant["round"]) {
    if (key !== progressKey()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST", headers: handoutHeaders(),
        body: JSON.stringify({ action: "open_compiled_variant", packId, itemId, vaultToken, round, receipt: plan.receipt, dueAt: plan.dueAt }),
      });
      if (res.status === 409) {
        setError(isEn ? "The retest isn't open yet. Try again later." : "还没到复测时间，请稍后再试。");
        return;
      }
      if (!res.ok) throw new Error();
      const variant: Variant = { ...await res.json(), round };
      if (key === progressKey()) onOpen(variant);
    } catch {
      setError(isEn ? "Couldn't open the variant. Try again or reimport the handout." : "未能打开变式，请重试或重新导入讲义。");
    } finally {
      setBusy(false);
    }
  }
  const style = "min-h-9 rounded-md border border-line bg-studio-float px-3 text-xs font-medium text-studio-pine disabled:opacity-50";
  return <div className="flex flex-wrap items-center gap-2 pt-2 text-xs text-text-2">
    <button type="button" className={style} disabled={busy} onClick={() => void open("now")}>
      {isEn ? "Practice a variant" : "练一道变式"}
    </button>
    {due ? <button type="button" className={style} disabled={busy} onClick={() => void open("retest")}>
      {retest === "complete" ? (isEn ? "Review retest" : "回看复测")
        : retest === "ready" ? (isEn ? "Start 48-hour retest" : "开始 48 小时复测")
        : (isEn ? "Continue retest" : "继续复测")}
    </button> : <time data-due={plan.dueAt} dateTime={new Date(plan.dueAt).toISOString()}>
      {isEn ? "Retest opens " : "复测开放于 "}{new Date(plan.dueAt).toLocaleString(isEn ? "en" : "zh-CN", { dateStyle: "short", timeStyle: "short" })}
    </time>}
    {!due && <button type="button" className="min-h-11 text-studio-pine underline underline-offset-4"
      onClick={() => saveRetestEvent(plan.dueAt, getVerifiedSessionNamespace()
        ? "/opening/review?tab=retests" : "/try?import=1", isEn)}>
      {isEn ? "Add to calendar" : "加入日历"}</button>}
    {error && <span role="alert" className="text-vermilion">{error}</span>}
  </div>;
}

// The original handout is session-only. Resume without persisting the source text.
function localRetests(key: string): HandoutRow[] {
  return Object.entries(readAllPackProgress(key) ?? {}).flatMap(([packId, progress]) => {
    const resume = progress?.resume;
    if (!resume || typeof resume.title !== "string" || typeof resume.vaultToken !== "string") return [];
    return Object.entries(progress.grades ?? {}).flatMap(([itemId, grade]) => {
      const plan = grade?.variantPlan;
      const id = itemId + "-retest";
      const retest = retestState(progress.grades[id], progress.assistedMap?.[id]);
      return validPlan(plan) && retest !== "complete" ? [{ packId, title: resume.title, vaultToken: resume.vaultToken, itemId, plan, retest }] : [];
    });
  }).sort((a, b) => a.plan.dueAt - b.plan.dueAt);
}

// Mark only receipts accepted by the server. A concurrent tab may have
// submitted a different plan or changed an answer while the request ran.
function acknowledgeMigration(key: string, receipts: readonly string[]) {
  const accepted = new Set(receipts);
  const all = readAllPackProgress(key);
  if (!all) return;
  let changed = false;
  for (const saved of Object.values(all)) {
    for (const grade of Object.values(saved?.grades ?? {})) {
      const plan = grade?.variantPlan;
      if (!plan || plan.synced || !accepted.has(plan.receipt)) continue;
      plan.synced = true;
      changed = true;
    }
  }
  if (!changed || key !== progressKey()) return;
  try { window.localStorage.setItem(key, JSON.stringify(all)); } catch { /* Safe to retry a duplicate migration. */ }
}

export function Math1ImportedRetests({ locale, onQueueChange, backLabel }: Pick<Math1CompiledPackPanelProps, "locale" | "backLabel"> & {
  onQueueChange?: (counts: HandoutCounts) => void;
}) {
  const isEn = locale === "en";
  const [key] = useState(progressKey);
  const signedIn = key !== PACK_PROGRESS_KEY;
  const [now, setNow] = useState(Date.now);
  const [active, setActive] = useState<{ packId: string; title: string; vaultToken?: string; variant: Variant }>();
  const [rows, setRows] = useState<HandoutRow[]>([]);
  const [sync, setSync] = useState<"loading" | "account" | "offline" | "local" | "expired">(signedIn ? "loading" : "local");
  useEffect(() => {
    if (active) return;
    let pending: AbortController | undefined;
    async function reload() {
      pending?.abort();
      if (key !== progressKey()) { setRows([]); setSync("expired"); return; }
      const local = localRetests(key);
      setNow(Date.now());
      if (!signedIn) { setRows(local); return; }
      const { signal } = pending = new AbortController();
      try {
        const queue = await fetchHandoutRetests(local, signal);
        if (signal.aborted || key !== progressKey()) return;
        if (!queue) { setRows([]); setSync("expired"); return; }
        if (queue.migrated?.length) acknowledgeMigration(key, queue.migrated);
        setRows(queue.retests);
        setSync("account");
      } catch {
        if (signal.aborted || key !== progressKey()) return;
        setRows(local);
        setSync("offline");
      }
    }
    const refresh = () => void reload();
    const storage = (event: StorageEvent) => { if (!event.key || event.key === key) refresh(); };
    refresh();
    window.addEventListener("storage", storage);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    return () => {
      pending?.abort();
      window.removeEventListener("storage", storage);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [active, key, signedIn]);
  const ready = rows.filter(row => row.plan.dueAt <= now).length;
  const next = rows[ready]?.plan.dueAt;
  useEffect(() => {
    if (!next) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, next - Date.now())));
    return () => window.clearTimeout(timer);
  }, [next, now]);
  useEffect(() => {
    onQueueChange?.({ ready, upcoming: rows.length - ready, unavailable: sync === "loading" || sync === "offline" || sync === "expired" });
  }, [ready, rows.length, onQueueChange, sync]);
  if (active) return <Math1CompiledPackPanel locale={locale} pack={active} initialVariant={active.variant}
    vaultToken={active.vaultToken} onClose={() => setActive(undefined)}
    backLabel={backLabel} />;
  if (sync === "loading") return <p role="status" className="p-3 text-sm text-text-2">{isEn ? "Checking handout retests…" : "正在读取讲义复测…"}</p>;
  if (sync === "expired") return <p role="status" className="p-3 text-sm text-text-2">{isEn
    ? "Sign in again to see your handout retests." : "请重新登录后查看讲义复测。"}</p>;
  if (!rows.length && sync !== "offline") return null;
  return <details open={ready > 0 || sync === "offline"} className="mx-auto mb-4 max-w-[68ch] px-4 pt-3 text-sm text-text">
    <summary className="cursor-pointer font-semibold">{isEn ? "Handout retests" : "讲义复测"} · {rows.length}</summary>
    <p className="mt-2 text-xs leading-5 text-text-2">{sync === "offline"
      ? (isEn ? "Could not sync. Showing this browser’s saved retests only." : "未能同步，仅显示本机保存的复测。")
      : sync === "account" ? (isEn ? "Available on your other devices. Practice does not change course mastery." : "登录同一账号即可在其他设备上复测。练习结果不计入课程掌握度。")
      : (isEn ? "Saved in this browser. Practice here does not change course mastery." : "保存在这台设备的浏览器里，练习结果不计入课程掌握度。")}</p>
    {[...rows].sort((a,b) => Number(String(b.plan.dueAt) === requestedRetest()) - Number(String(a.plan.dueAt) === requestedRetest()))
      .map(({ packId, title, vaultToken, itemId, plan, retest }) => <div key={packId + itemId} className="border-b border-line py-3">
      {String(plan.dueAt) === requestedRetest() ? (isEn ? "Scheduled retest" : "日历预约的复测") : title} · {isEn ? "Q" : "题目 "}{itemId.slice(5)}
      {retest === "assisted" && <span>{isEn ? " · Used a hint" : " · 上次看过提示"}</span>}
      <VariantButtons {...{ packId, itemId, plan, isEn, retest }} vaultToken={vaultToken}
        onOpen={variant => setActive({ packId, title, vaultToken, variant })} />
    </div>)}
  </details>;
}

type PackViewProps = Math1CompiledPackPanelProps | (Omit<Math1CompiledPackPanelProps, "pack" | "initialVariant" | "vaultToken"> & {
  vaultToken?: string;
  pack: Pick<CompiledExamPack, "packId" | "title">; initialVariant: Variant;
});

// Starting a different handout discards pending UI work from the old one.
export function Math1CompiledPackPanel(props: PackViewProps) {
  return <PackView key={props.pack.packId} {...props} />;
}

function PackView({
  locale,
  pack,
  vaultToken,
  onClose,
  backLabel,
  initialVariant,
}: PackViewProps) {
  const isEn = locale === "en";
  const [variant, setVariant] = useState(initialVariant);
  // Every open receives a fresh variant. A late response for a closed view
  // must not uncover its answer when the student opens the same retest again.
  const [visibleAttempt, setVisibleAttempt] = useState<Variant>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (variant) heading.current?.focus(); }, [variant]);
  const [key] = useState(progressKey);
  const [savedPack] = useState(() => loadPackProgress(key, pack.packId));
  const [answers, setAnswers] = useState<Record<string, string>>(savedPack?.answers ?? {});
  const [assistedMap, setAssistedMap] = useState<Record<string, boolean>>(savedPack?.assistedMap ?? {});
  const [grades, setGrades] = useState<Record<string, ItemGradeState>>(savedPack?.grades ?? {});
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [guide, setGuide] = useState<{ packId: string; id: string; fields: NonNullable<PracticeItem["fields"]> }>();

  // Track this panel separately from the most recent snapshot in storage.
  const lastSave = useRef({ answers, assistedMap, grades });
  const [unsaved, setUnsaved] = useState(false);
  const save = useCallback(() => {
    const before = lastSave.current;
    const current = { answers, assistedMap, grades };
    if (answers === before.answers && assistedMap === before.assistedMap && grades === before.grades) return;
    const changedGrades = edits(before.grades, grades);
    const saved = savePackProgress(key, pack.packId, {
      answers: edits(before.answers, answers),
      assistedMap: edits(before.assistedMap, assistedMap),
      grades: changedGrades,
      updatedAt: Date.now(),
      resume: vaultToken && Object.values(changedGrades).some(g => validPlan(g?.variantPlan))
        ? { title: pack.title, vaultToken }
        : undefined,
    });
    setUnsaved(!saved);
    if (!saved) return;
    if (Object.keys(saved).length) {
      current.grades = { ...grades, ...saved };
      setGrades(prev => prev === grades ? current.grades : prev);
    }
    lastSave.current = current;
  }, [key, pack.packId, pack.title, vaultToken, answers, assistedMap, grades]);
  useEffect(save, [save]);

  function retryRetest(id: string, grade: ItemGradeState) {
    setVisibleAttempt(undefined);
    setAnswers(prev => ({ ...prev, [id]: "" }));
    setAssistedMap(prev => ({ ...prev, [id]: false }));
    setErrorById(prev => ({ ...prev, [id]: "" }));
    setGrades(prev => ({ ...prev, [id]: { ...grade, checkedAnswer: undefined, retrying: true } }));
    heading.current?.focus();
  }

  function finishRequest(id: string) {
    setPendingIds(prev => {
      const remaining = new Set(prev);
      remaining.delete(id);
      return remaining;
    });
  }

  async function openGuide(item: PracticeItem) {
    setPendingIds(prev => new Set(prev).add(item.id));
    setErrorById(prev => ({ ...prev, [item.id]: "" }));
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST", headers: handoutHeaders(),
        body: JSON.stringify({ action: "open_proof_guide", packId: pack.packId, itemId: item.id, vaultToken }),
      });
      if (!res.ok) throw new Error();
      const { fields } = await res.json() as { fields: NonNullable<PracticeItem["fields"]> };
      setGuide({ packId: pack.packId, id: item.id, fields });
    } catch {
      setErrorById(prev => ({ ...prev, [item.id]: isEn ? "Couldn't load steps. Please retry." : "分步练习暂时打不开，请重试。" }));
    } finally { finishRequest(item.id); }
  }

  async function handleSubmit(item: PracticeItem, revealSpoiler = false) {
    if (key !== progressKey()) return;
    const raw = (answers[item.id] ?? "").trim();
    if (!revealSpoiler && !raw) {
      const message = item.capability === "unverified_refused" ? "请先写下你的思路，再提交自核。" : "请先填写或选择答案后再提交检查。";
      setErrorById((prev) => ({ ...prev, [item.id]: isEn ? "Write or select your answer first." : message }));
      return;
    }
    const assisted = !!item.freeProof || revealSpoiler || Boolean(assistedMap[item.id]) || Boolean(grades[item.id]?.assisted && !grades[item.id]?.retrying)
      || (variant?.round === "retest" && (
        retestState(grades[item.id]) === "assisted"
        || (key === progressKey() && savedRetestHint(loadPackProgress(key, pack.packId), item.id))
      ));
    setPendingIds(prev => new Set(prev).add(item.id));
    setErrorById((prev) => ({ ...prev, [item.id]: "" }));
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: handoutHeaders(),
        body: JSON.stringify({
          action: "grade_compiled_item",
          title: pack.title,
          packId: variant?.packId ?? pack.packId,
          vaultToken: variant?.vaultToken ?? vaultToken,
          itemId: item.id,
          capability: item.capability,
          // Preserve blank first or last fields. Their positions matter when marking a partial attempt.
          userAnswer: item.fields ? answers[item.id] ?? "" : raw,
          assisted,
          ...(revealSpoiler ? { revealSpoiler: true } : {}),
        }),
      });
      const json = (await res.json()) as { result?: ItemGradeState; error?: string; code?: string };
      if (!res.ok || !json.result) {
        const english = json.code === "missing_operator"
          ? "Add an operator between the numbers. For a mixed number, use a plus sign before the fraction."
          : json.code === "motion_format" ? "Enter all three values in SI units. Fractions are fine."
          : json.code === "field_format" ? "Enter a separate answer for each field."
          : "Couldn't check this answer. Please try again.";
        setErrorById((prev) => ({ ...prev, [item.id]: isEn ? english : json.error ?? "检查失败，请稍后重试。" }));
        return;
      }
      if (key !== progressKey()) return;
      const result = json.result;
      if (variant?.round === "retest") setVisibleAttempt(variant);
      if (revealSpoiler) setAssistedMap(prev => ({ ...prev, [item.id]: true }));
      setGrades(prev => ({ ...prev, [item.id]: {
        ...result, assisted, checkedAnswer: raw,
        variantPlan: !result.variantPlan?.synced && validPlan(prev[item.id]?.variantPlan) ? prev[item.id]?.variantPlan : result.variantPlan,
      } }));
    } catch {
      setErrorById((prev) => ({ ...prev, [item.id]: isEn ? "Check your connection and try again." : "网络异常，未能完成检查。" }));
    } finally {
      finishRequest(item.id);
    }
  }

  const variantLabel = variant?.round === "retest" ? (isEn ? "48-hour retest" : "48 小时复测") : (isEn ? "Practice variant" : "同类变式");
  const items: readonly PracticeItem[] = variant ? [{
    id: variant.itemId, prompt: variant.prompt, label: (isEn ? "Question " : "题目 ") + variant.itemId.split("-")[1],
    capability: "final_only", interactionKind: "free_expr", practiceFocus: variant.practiceFocus,
    hasSealedSpoiler: true, engineLabelZh: "核对最终答案", reasonZh: "",
  }] : "items" in pack ? pack.items : [];
  return (
    <section
      data-testid="math1-compiled-pack-panel"
      aria-label={isEn ? "Imported questions" : "导入试卷无剧透演练"}
      className="mx-auto max-w-[68ch] space-y-5 border-b border-line pb-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-hair pb-3">
        <div>
          <p className="text-[11px] font-medium text-studio-pine">{isEn ? "Practice with your own questions" : "我的试卷练习"}</p>
          <h2 ref={heading} tabIndex={-1} className="mt-0.5 font-serif text-lg font-semibold text-text">{variant ? variantLabel : pack.title}</h2>
          {variant && <p className="mt-1 text-xs text-text-2">
            {isEn ? "Use the same method. This counts as practice only." : "解法相同，计算量相近。结果仅记为练习。"}
          </p>}
          {!variant && !isEn && "adaptation" in pack && pack.adaptation.coverageManifest && (
            <p className="mt-1 text-xs text-text-2">{pack.adaptation.coverageManifest.honestSummaryZh}</p>
          )}
        </div>
        <button
          type="button"
          onClick={variant && !initialVariant ? () => setVariant(undefined) : onClose}
          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-line bg-studio-float px-2.5 text-xs text-text-2 hover:text-text"
        >
          <X className="h-3.5 w-3.5" />
          {variant && !initialVariant ? (isEn ? "Back to my questions" : "返回我的讲义") : backLabel ?? (isEn ? "Back to practice" : "返回冲刺卷")}
        </button>
      </div>

      {unsaved && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-vermilion">
          <span>{isEn
            ? "Changes aren’t saved. Keep this page open."
            : "进度还没保存，请先别关页面。"}</span>
          <button type="button" className="min-h-10 rounded-md border border-current px-3" onClick={save}>
            {isEn ? "Retry save" : "重新保存"}
          </button>
        </div>
      )}

      <div className="divide-y divide-line-hair">
        {items.map((source) => {
          const guided = guide?.packId === pack.packId && guide.id === source.id;
          const item = guided ? { ...source, fields: guide.fields } : source;
          const label = item.prompt.startsWith(item.label.replace(/\s+/g, " ").trim()) ? null : item.label;
          const previous = grades[item.id];
          const changedFields = item.fields && previous?.checkedAnswer !== undefined
            && previous.checkedAnswer !== (answers[item.id] ?? "").trim();
          const grade = previous?.retrying || changedFields ? undefined : previous;
          const checkedOption = item.options?.find(opt => opt.id === grade?.checkedAnswer);
          const assistedRetest = variant?.round === "retest" && retestState(previous, assistedMap[item.id]) === "assisted";
          const err = errorById[item.id];
          const val = answers[item.id] ?? "";
          const motion = item.practiceFocus === "motion";
          const fields: PracticeItem["fields"] = item.fields ?? (motion
            ? (isEn ? ["Distance (m)", "Average velocity (m/s)", "Average speed (m/s)"]
              : ["路程（m）", "平均速度（m/s）", "平均速率（m/s）"]).map(label => ({ label })) : undefined);
          const separator = motion ? ";" : "\n";
          const parts = val.split(separator);
          const hints = item.practiceFocus && prompts[item.practiceFocus];
          const isBusy = pendingIds.has(item.id);
          if (assistedRetest && grade && visibleAttempt !== variant) {
            return (
              <article key={item.id} data-testid={`compiled-item-${item.id}`} className="space-y-3 py-4">
                {label && <span className="text-xs font-semibold text-text">{label}</span>}
                <p className="text-sm leading-relaxed text-text">{item.prompt}</p>
                <p className="text-xs text-text-2">
                  {isEn ? "You used a hint last time. Your previous answer is hidden." : "上次用过提示，已为你遮住上次的答案。"}
                </p>
                <div className="flex flex-wrap items-center gap-4">
                  <button type="button" disabled={isBusy} onClick={() => retryRetest(item.id, grade)}
                    className="min-h-10 rounded-lg bg-studio-pine px-4 text-sm font-semibold text-studio-on-pine">
                    {isEn ? "Try again" : "重新做"}
                  </button>
                  <button type="button" disabled={isBusy} onClick={() => {
                    setVisibleAttempt(variant);
                    heading.current?.focus();
                  }} className="min-h-10 text-sm text-text-2 underline underline-offset-2">
                    {isEn ? "Review last attempt" : "查看上次作答"}
                  </button>
                </div>
              </article>
            );
          }
          const selfCheck = item.capability === "unverified_refused";
          const proofKey = selfCheck ? item.id : item.id + "-proof";
          const writeProof = item.freeProof && getVerifiedSessionNamespace();
          const submitLabel = isEn
            ? selfCheck ? (item.hasSealedSpoiler ? "Submit and compare" : "Self-check") : "Check answer"
            : selfCheck ? (item.hasSealedSpoiler ? "提交思路并解封自核" : "提交思路自核") : "提交检查";
          return (
            <article key={item.id} data-testid={`compiled-item-${item.id}`} className="space-y-3 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {label && <span className="font-semibold text-text">{label}</span>}
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.hasSealedSpoiler && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-text-3">
                      <Lock className="h-3 w-3" />
                      {isEn ? (grade?.revealedSpoiler ? "Answer shown" : "Answer hidden") : grade?.revealedSpoiler ? "已解封核对" : "已封存答案"}
                    </span>
                  )}
                  <span
                    className={
                      item.capability === "step_verifiable"
                        ? "text-[11px] font-medium text-studio-pine"
                        : item.capability === "final_only"
                          ? "text-[11px] text-text-2"
                          : "text-[11px] font-medium text-vermilion"
                    }
                  >
                    {isEn ? (item.freeProof ? "Proof review" : selfCheck ? "Self-check" : item.capability === "step_verifiable" ? "Check each part" : "Final answer check") : item.engineLabelZh}
                  </span>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-text">{item.prompt}</p>
              {item.variantStatus === "ready" && !grade && <p className="text-xs text-text-2">
                {key === PACK_PROGRESS_KEY
                  ? (isEn ? "Submit to unlock a variant and schedule a retest on this browser in 48 hours." : "提交后可练变式，48 小时后回到这个浏览器复测。")
                  : (isEn ? "Submit to unlock a variant. Your retest will be in Review in 48 hours." : "提交后可练变式。48 小时后登录同一账号，在复习页复测。")}
              </p>}

              {item.freeProof && !selfCheck && <button type="button" disabled={isBusy}
                className="min-h-10 text-sm text-studio-pine underline underline-offset-2"
                onClick={() => {
                  if (!guided) return void openGuide(item);
                  setErrorById(prev => ({ ...prev, [item.id]: "" }));
                  setGuide(undefined);
                }}>
                {guided ? (isEn ? "Back to my proof" : "回到自由证明")
                  : (isEn ? "Show guided steps (assisted)" : "改做分步练习（会显示提示，记为受助）")}
              </button>}
              {item.freeProof && <div hidden={guided}>
                {err && !guided && !selfCheck && <p role="alert">{err}</p>}
                {writeProof && vaultToken ?
                  <FreeProof key={pack.packId + "/" + item.id} source={{ packId: pack.packId, vaultToken }}
                    itemId={item.id} en={isEn} value={answers[proofKey] ?? ""}
                    onChange={text => setAnswers(prev => ({ ...prev, [proofKey]: text }))} />
                  : <p className="text-sm text-text-2">{isEn ? "Sign in to check a written proof." : "登录后可以输入完整证明或拍照检查。"}</p>}
              </div>}
              {(!item.freeProof || guided || selfCheck) && <>
              {item.interactionKind === "mcq" && item.options ? (
                <div role="radiogroup" aria-label={`${item.label} ${isEn ? "Options" : "选项"}`} className="grid gap-1.5 sm:grid-cols-2">
                  {item.options.map((opt) => {
                    const selected = val === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setAnswers((prev) => ({ ...prev, [item.id]: opt.id }))}
                        className={`min-h-10 rounded-md border px-3 py-2 text-left text-xs transition-colors ${
                          selected
                            ? "border-studio-pine bg-studio-pine-soft font-medium text-text"
                            : "border-line bg-studio-float text-text-2 hover:text-text"
                        }`}
                      >
                        <span className="font-mono font-semibold">{opt.id}.</span> {opt.text}
                      </button>
                    );
                  })}
                </div>
              ) : fields ? (
                <fieldset disabled={isBusy} className="min-w-0 space-y-2">
                  <legend className="text-xs text-text-2">
                    {motion ? (isEn ? "Use exact values or fractions." : "请填精确值，可用分数。")
                      : isEn ? "Only the requested fields are checked." : item.reasonZh}
                    {fields.some(f => f.example?.startsWith("[")) && (isEn
                      ? " Separate entries with commas and rows with semicolons."
                      : " 矩阵用逗号分列、分号换行。整体除以根号可写 [a,b; c,d]/√2。")}
                  </legend>
                  <div className={"grid gap-3 " + (motion ? "sm:grid-cols-3" : fields.length > 1 ? "sm:grid-cols-2" : "")}>
                    {fields.map(({ label, example, choices }, i) => {
                      const wrong = grade?.mismatched?.includes(i);
                      const control = {
                        value: parts[i] ?? "", "aria-invalid": !!wrong,
                        className: "mt-1 min-h-10 w-full rounded-md border bg-studio-float px-2 text-sm text-text " +
                          (wrong ? "border-vermilion" : "border-line"),
                        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
                          const value = motion ? e.target.value.replace(/[;；]/g, "") : e.target.value;
                          setAnswers(prev => {
                            const before = (prev[item.id] ?? "").split(separator);
                            return { ...prev, [item.id]: fields.map((_, j) => j === i ? value : before[j] ?? "").join(separator) };
                          });
                          if (item.fields && grade) {
                            if (grade.assisted || grade.revealedSpoiler) setAssistedMap(prev => ({ ...prev, [item.id]: true }));
                            // Keep the checked answer for other tabs, but never mark different field values as checked.
                          }
                        },
                      };
                      return <label key={label} className="min-w-0 text-xs text-text-2">
                        {label}{wrong && <span className="ml-1 text-vermilion">{isEn ? "Check" : "待检查"}</span>}
                        {choices ? <select {...control}>
                          <option value="">{isEn ? "Select" : "请选择"}</option>
                          {choices.map(option => <option key={option}>{option}</option>)}
                        </select> : <input type="text" placeholder={example} {...control} />}
                      </label>;
                    })}
                  </div>
                </fieldset>
              ) : writeProof && selfCheck ? null : item.capability === "unverified_refused" ? (
                <textarea
                  rows={3}
                  value={val}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder={isEn ? "Write down your key steps and assumptions." : "写下你的关键步骤和定理前提。"}
                  className="w-full rounded-md border border-line bg-studio-float p-2.5 text-xs text-text focus:border-studio-pine focus:outline-none"
                />
              ) : (
                <input
                  type="text"
                  value={val}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder={isEn ? "Enter an expression or value" : "输入你的最终表达式或数值（如 -2/5 或 0x00402）"}
                  className="min-h-10 w-full rounded-md border border-line bg-studio-float px-3 font-mono text-xs text-text focus:border-studio-pine focus:outline-none"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                {item.capability !== "unverified_refused" ? (
                  <label className="inline-flex items-center gap-1.5 text-xs text-text-2">
                    <input
                      type="checkbox"
                      checked={!!item.freeProof || assistedRetest || Boolean(grade?.assisted || assistedMap[item.id])}
                      disabled={!!item.freeProof || isBusy || assistedRetest || grade?.assisted}
                      onChange={(e) => setAssistedMap((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                    />
                    {isEn ? "I used a hint" : "本次用过提示"}
                  </label>
                ) : (
                  !writeProof && <span className="text-[11px] text-text-3">{isEn ? (item.variantStatus === "conflict" ? "Check the answer key and numbering." : "This question needs a manual check.") : item.reasonZh}</span>
                )}
                {(!writeProof || !selfCheck || item.hasSealedSpoiler) && <button
                  type="button"
                  disabled={isBusy || (!!writeProof && selfCheck && !val.trim())}
                  onClick={() => void handleSubmit(item)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-studio-pine px-3.5 text-xs font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-45"
                >
                  {isBusy ? (isEn ? "Checking…" : "检查中…") : submitLabel}
                </button>}
              </div>

              {err && <p role="alert" className="text-xs text-vermilion">{err}</p>}
              {previous?.retrying && <p className="text-xs text-text-2">
                {isEn ? "Same question, answer hidden. Try the steps again from scratch."
                  : "还是刚才那道题，答案已遮住。试着从头推一遍。"}
              </p>}

              {grade && (
                <div
                  role="status"
                  data-testid={`compiled-grade-${item.id}`}
                  className="space-y-1.5 border-l-2 border-line-strong bg-studio-well px-3 py-2 text-xs"
                >
                  {typeof grade.checkedAnswer === "string" && grade.checkedAnswer !== val.trim() && (
                    <p className="break-words text-warn">
                      {isEn ? "Draft not checked. The last result was for “" : "当前草稿还没检查。上次提交的是「"}
                      {checkedOption ? `${checkedOption.id}. ${checkedOption.text}` : grade.checkedAnswer}
                      {isEn ? "”." : "」。"}
                    </p>
                  )}
                  <p className="flex items-center gap-1.5 font-medium text-text">
                    {grade.masteryOutcome === "hollow" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-studio-pine" />
                    ) : grade.masteryOutcome === "retry" ? (
                      <RotateCcw className="h-3.5 w-3.5 text-vermilion" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 text-warn" />
                    )}
                    {item.variantStatus === "conflict"
                      ? (isEn ? "Check the question number and answer in your handout." : "请核对讲义中的题号和答案，这道题先由你自查。")
                      : assistedRetest && grade.correct
                        ? (isEn ? "Correct with a hint. This retest stays on your list." : "看过提示后答对了。这道题会保留在复测列表里。")
                        : isEn ? englishFeedback(grade) : grade.feedbackZh}
                  </p>
                  {grade.mismatched?.length ? <p role="status">{isEn ? "Check " : "再检查一下"}
                    {grade.mismatched.map(i => fields?.[i]?.label).join(isEn ? ", " : "、")}</p> : null}
                  {hints && grade.masteryOutcome === "retry" && !grade.revealedSpoiler && <>
                    {grade.hintStep !== undefined && <p>{hints[grade.hintStep][isEn ? 1 : 0]}</p>}
                    <button type="button" className="min-h-9 font-medium text-studio-pine underline underline-offset-2" disabled={isBusy}
                      onClick={() => setGrades(prev => ({ ...prev, [item.id]: { ...grade, assisted: true, hintStep: grade.hintStep === 0 ? 1 : 0 } }))}>
                      {grade.hintStep === undefined ? (isEn ? "One hint" : "只提示一步") : (isEn ? "Explain differently" : "换个讲法")}
                    </button>
                  </>}
                  {grade.revealedSpoiler ? (
                    <p className="whitespace-pre-wrap border-t border-line-hair pt-1.5 font-mono text-[11px] text-text-2">
                      {item.variantStatus === "conflict" ? (isEn ? "Original text · " : "讲义原文 · ")
                        : (isEn ? "Reference answer · " : "参考答案 · ")}{grade.revealedSpoiler}
                    </p>
                  ) : grade.masteryOutcome === "retry" && item.hasSealedSpoiler ? (
                    <div className="border-t border-line-hair pt-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSubmit(item, true)}
                        className="text-[11px] font-medium text-text-2 underline underline-offset-2 hover:text-text"
                      >
                        {isEn ? "Show the answer and mark as assisted" : "查看参考解析，记为受助"}
                      </button>
                    </div>
                  ) : null}
                  {assistedRetest && <button type="button" disabled={isBusy} onClick={() => retryRetest(item.id, grade)}
                    className="min-h-9 font-semibold text-studio-pine underline underline-offset-2">
                    {isEn ? "Hide answer and retry" : "遮住答案，重新练习"}
                  </button>}
                </div>
              )}
              {validPlan(grade?.variantPlan) && <VariantButtons packId={pack.packId} vaultToken={vaultToken} itemId={item.id}
                plan={grade.variantPlan} isEn={isEn} onOpen={setVariant}
                retest={retestState(grades[item.id + "-retest"], assistedMap[item.id + "-retest"])} />}
              </>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function englishFeedback(grade: ItemGradeState) {
  if (!grade.verified) {
    return grade.revealedSpoiler ? "Compare your reasoning with the reference." : "No reference answer found. Check your work manually.";
  }
  if (grade.correct) return grade.assisted ? "Correct with a hint. This counts as practice only." : "Correct for this practice attempt.";
  return grade.revealedSpoiler ? "Answer shown. Try it again without help." : "Try again. The answer is still hidden.";
}
