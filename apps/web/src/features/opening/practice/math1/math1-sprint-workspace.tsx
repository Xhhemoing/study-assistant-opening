"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CompiledExamPack } from "@aistudy/domain";
import { BookOpen, Cloud, Compass, GraduationCap, Moon, ScrollText, Sun, Target, Wand2 } from "lucide-react";
import { computeSelfOptimizationDirectives } from "@aistudy/domain";
import { useAppearancePreferences } from "../../settings/appearance-preferences";
import {
  calculatedHere,
  computeMath1DiagnosticReport,
  createInitialMath1SprintState,
  loadMath1SprintState,
  loadMath1SyncCode,
  mergeMath1SprintStates,
  normalizeMath1SyncCode,
  pendingPracticeItems,
  practiceAttemptTime,
  practiceLedger,
  practiceForAtom,
  recordPractice,
  saveMath1SprintState,
  saveMath1SyncCode,
  submitDiagnostic,
  type Math1SprintPersistedState,
} from "../math1-exam-store";
import type { Math1CurriculumPayload, Math1Draft, Math1PracticeTarget, Math1ReviewReply } from "../math1-exam-types";
import { math1PersistedStateSchema } from "../math1-exam-types";
import { Math1CloudSyncModal, type CloudSyncStatus } from "./math1-cloud-sync-modal";
import { Math1DiagnosticPanel } from "./math1-diagnostic-panel";
import { Math1KnowledgePanel } from "./math1-knowledge-panel";
import { Math1LearnPanel } from "./math1-learn-panel";
import { EXAMPLE_STEPS } from "./math1-lessons-data";
import { Math1ReviewPanel } from "./math1-review-panel";
import { Math1MaterialAdapterDrawer } from "./math1-material-adapter-drawer";
import { Math1CompiledPackPanel } from "./math1-compiled-pack-panel";
import { Math1PracticePanel } from "./math1-practice-panel";
import { Math1TheoremVault } from "./math1-theorem-vault";
import type { SprintTopbarTab, StudyDepth } from "../v19/stage-types";

export type Math1SprintTab = Math1SprintPersistedState["activeTab"];

export type Math1TopbarSnapshot = Readonly<{
  activeTab: Math1SprintTab;
  activeAtomLabel: string;
  correctCount: number;
  pendingCount: number;
}>;

export type Math1TopbarActions = Readonly<{
  selectTab: (tab: Math1SprintTab) => void;
  goPractice: () => void;
  openSync: () => void;
  openAdapter: () => void;
}>;

export const MATH1_SPRINT_TABS: readonly SprintTopbarTab[] = [
  { id: "diagnostic", label: "态势定位", shortLabel: "定位" },
  { id: "knowledge", label: "星座脉络", shortLabel: "星图" },
  { id: "learn", label: "精讲学习", shortLabel: "精讲" },
  { id: "practice", label: "真题实战", shortLabel: "实战" },
  { id: "theorems", label: "原卷定理", shortLabel: "定理" },
];

export type Math1SprintWorkspaceProps = {
  initialCurriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  onSwitchToV22Studio?: () => void;
  embedded?: boolean;
  studyDepth?: StudyDepth;
  onChangeStudyDepth?: (next: StudyDepth) => void;
  onTopbarSnapshot?: (snapshot: Math1TopbarSnapshot) => void;
  topbarActionsRef?: { current: Math1TopbarActions | null };
};

type SprintTab = Math1SprintTab;

const ACTIVE_PACK_STORAGE_KEY = "aistudy.math1.active_pack.v1";

function loadActiveCompiledPack(): { pack: CompiledExamPack; vaultToken: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_PACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { pack?: CompiledExamPack; vaultToken?: string };
    if (parsed?.pack?.packId && typeof parsed.vaultToken === "string" && Array.isArray(parsed.pack.items)) {
      return { pack: parsed.pack, vaultToken: parsed.vaultToken };
    }
    return null;
  } catch {
    return null;
  }
}

function saveActiveCompiledPack(value: { pack: CompiledExamPack; vaultToken: string } | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!value) window.sessionStorage.removeItem(ACTIVE_PACK_STORAGE_KEY);
    else window.sessionStorage.setItem(ACTIVE_PACK_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

const OPTICAL_LENS_NAV: readonly Readonly<{
  id: SprintTab;
  scale: string;
  label: string;
  shortLabel: string;
  icon: typeof Target;
}>[] = [
  { id: "diagnostic", scale: "0.15", label: "态势定位", shortLabel: "定位", icon: Target },
  { id: "knowledge", scale: "0.40", label: "星座脉络", shortLabel: "星图", icon: Compass },
  { id: "learn", scale: "0.60", label: "精讲学习", shortLabel: "学习", icon: BookOpen },
  { id: "practice", scale: "0.80", label: "真题实战", shortLabel: "实战", icon: GraduationCap },
  { id: "theorems", scale: "0.95", label: "原卷定理", shortLabel: "定理", icon: ScrollText },
];

export function Math1SprintWorkspace({
  initialCurriculum,
  liveModelReady,
  onSwitchToV22Studio,
  embedded = false,
  studyDepth = "standard",
  onChangeStudyDepth,
  onTopbarSnapshot,
  topbarActionsRef,
}: Math1SprintWorkspaceProps) {
  const { resolvedTheme, updatePreferences } = useAppearancePreferences();
  const isDark = resolvedTheme === "dark";

  const defaultAtom = initialCurriculum.atoms[0]?.id ?? "A01";
  const defaultProblem = initialCurriculum.mockProblems[0]?.id ?? "P1";

  const [state, setState] = useState<Math1SprintPersistedState>(() =>
    createInitialMath1SprintState(defaultAtom, defaultProblem),
  );
  const activeVariant = initialCurriculum.variantProblems.find(v => v.id === state.practiceItemId);
  const activeProblem = initialCurriculum.mockProblems.find(p => p.id === state.activeProblemId)
    ?? initialCurriculum.mockProblems[0]!;
  const activeSub = activeProblem.subparts.find(s => s.id === state.practiceItemId) ?? activeProblem.subparts[0]!;
  const itemId = activeVariant?.id ?? activeSub.id;
  const itemAtomId = activeVariant?.linkedAtomId ?? activeSub.atomId;
  const [adapterOpen, setAdapterOpen] = useState(false);
  const [activeCompiledPack, setActiveCompiledPack] = useState<{
    pack: CompiledExamPack;
    vaultToken: string;
  } | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncCode, setSyncCode] = useState<string | null>(null);
  const [syncMode, setSyncMode] = useState<"account" | "sync_code" | "none">("none");
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>("local_only");
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [reviews, setReviews] = useState<Math1ReviewReply["reviews"]>([]);
  const [pendingOnly, setPendingOnly] = useState(false);
  const [resumeWriting, setResumeWriting] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const syncGeneration = useRef(0);
  const saving = useRef(Promise.resolve());
  const lastSaved = useRef<Math1SprintPersistedState | null>(null);

  const pushToCloud = useCallback((code: string | null, snapshot: Math1SprintPersistedState) => {
    const generation = syncGeneration.current;
    saving.current = saving.current.then(async () => {
      if (generation !== syncGeneration.current || snapshot === lastSaved.current) return;
      setSyncStatus("syncing");
      setSyncError(null);
      try {
        const res = await fetch("/api/opening/practice/math1-exam", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync_save", syncCode: code ?? undefined, state: snapshot }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json() as { updatedAt: number };
        if (generation !== syncGeneration.current) return;
        lastSaved.current = snapshot;
        if (stateRef.current === snapshot) {
          setLastSyncedAt(json.updatedAt);
          setSyncStatus("synced");
        }
      } catch {
        if (generation !== syncGeneration.current) return;
        setSyncStatus("error");
        setSyncError("云端保存失败。进度已保存在本机，可重新同步。");
      }
    });
    return saving.current;
  }, []);

  const pullFromCloud = useCallback(async (code: string | null, forceSave = false) => {
    const generation = ++syncGeneration.current;
    const beforeLoad = stateRef.current;
    lastSaved.current = null;
    setSyncMode("none");
    setSyncStatus("syncing");
    setSyncError(null);
    try {
      await saving.current;
      if (generation !== syncGeneration.current) return;
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_load", syncCode: code ?? undefined }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json() as {
        synced: boolean;
        mode: "account" | "sync_code" | "none";
        state?: Math1SprintPersistedState | null;
        updatedAt?: number | null;
      };
      if (generation !== syncGeneration.current) return;
      if (!json.synced || json.mode === "none") {
        setSyncStatus("local_only");
        return;
      }

      const latest = stateRef.current;
      let merged = latest;
      if (json.state) {
        // A late response must keep the student's current screen and edits.
        const local = latest === beforeLoad ? latest : { ...latest, updatedAt: Date.now() };
        merged = mergeMath1SprintStates(local, json.state);
        stateRef.current = merged;
        setState(merged);
      }
      setSyncMode(json.mode);
      if (!forceSave && json.state && JSON.stringify(merged) === JSON.stringify(json.state)) {
        lastSaved.current = merged;
        setLastSyncedAt(json.updatedAt ?? null);
        setSyncStatus("synced");
      } else {
        await pushToCloud(code, merged);
      }
    } catch {
      if (generation !== syncGeneration.current) return;
      setSyncStatus(code ? "error" : "local_only");
      if (code) setSyncError("拉取云端进度失败，已保留本机进度。");
    }
  }, [pushToCloud]);

  useEffect(() => {
    const loaded = loadMath1SprintState(defaultAtom, defaultProblem);
    let initialCode = loadMath1SyncCode();
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const fromUrl = normalizeMath1SyncCode(url.searchParams.get("sync"));
      if (fromUrl) {
        initialCode = fromUrl;
        saveMath1SyncCode(fromUrl);
      }
    }
    stateRef.current = loaded;
    setState(loaded);
    setActiveCompiledPack(loadActiveCompiledPack());
    setSyncCode(initialCode);
    setHydrated(true);
    if (typeof fetch === "function") {
      void pullFromCloud(initialCode);
    }
    return () => { syncGeneration.current++; };
  }, [defaultAtom, defaultProblem, pullFromCloud]);

  useEffect(() => {
    if (!hydrated) return;
    saveMath1SprintState({ ...state, updatedAt: Date.now() });
    if (syncMode === "none" || state === lastSaved.current) return;
    const timer = setTimeout(() => void pushToCloud(syncCode, state), 1200);
    return () => clearTimeout(timer);
  }, [hydrated, state, syncCode, syncMode, pushToCloud]);

  async function handleApplySyncCode(nextCode: string) {
    if (nextCode !== syncCode) setReviews([]);
    saveMath1SyncCode(nextCode);
    setSyncCode(nextCode);
    await pullFromCloud(nextCode, true);
  }

  function handleClearSyncCode() {
    setReviews([]);
    syncGeneration.current++;
    saveMath1SyncCode(null);
    setSyncCode(null);
    setSyncMode("none");
    setSyncStatus("local_only");
    setLastSyncedAt(null);
    setSyncError(null);
  }

  useEffect(() => {
    if (!hydrated) return;
    saveActiveCompiledPack(activeCompiledPack);
  }, [hydrated, activeCompiledPack]);

  const planningLedger = useMemo(() => practiceLedger(state.ledger, reviews), [state.ledger, reviews]);
  const verified = useMemo(() => new Set(reviews.filter(r => Boolean(r.longTermMastered) &&
    !Object.values(state.ledger).some(row => row.atomId === r.atomId && row.outcome === "retry" &&
      practiceAttemptTime(row) > r.updatedAt)
  ).map(r => r.atomId)), [reviews, state.ledger]);
  const exposed = useMemo(() => {
    const ids = new Set(Object.entries(state.drafts ?? {}).filter(([, d]) => d.assisted).map(([id]) => id));
    for (const { id } of initialCurriculum.atoms) {
      const lesson = state.lessons?.[id];
      const legacyCompletion = !lesson && state.completedLessonIds.includes(id);
      for (const [item, step] of Object.entries(EXAMPLE_STEPS[id] ?? {})) {
        if (legacyCompletion || (lesson?.furthest ?? 0) >= step) ids.add(item);
      }
      if (id === "A06" && (legacyCompletion || lesson?.picked)) ids.add("V31");
    }
    return ids;
  }, [initialCurriculum.atoms, state.drafts, state.lessons, state.completedLessonIds]);
  const diagnosticReport = useMemo(() => {
    if (!state.diagnosticSubmitted) return null;
    return computeMath1DiagnosticReport(
      initialCurriculum, state.firstAnswers ?? {}, planningLedger, verified, exposed, state.firstAnswerAt,
    );
  }, [initialCurriculum, state.firstAnswers, state.firstAnswerAt, state.diagnosticSubmitted, planningLedger, verified, exposed]);
  const nextForTopic = practiceForAtom(initialCurriculum, itemAtomId, planningLedger, exposed);
  const nextInPlan = diagnosticReport?.sprintPlan.find(step => step.target)?.target;

  const weakAtomIds = useMemo(
    () => new Set(diagnosticReport?.weakAtomIds ?? []),
    [diagnosticReport],
  );
  const strongAtomIds = useMemo(
    () => new Set(diagnosticReport?.strongAtomIds ?? []),
    [diagnosticReport],
  );
  const focusAtomId = state.activeTab === "learn" ? state.activeAtomId : itemAtomId;
  const mistake = initialCurriculum.diagnosticQuestions.find(q =>
    q.atomId === focusAtomId && state.firstAnswers?.[q.id] && state.firstAnswers[q.id] !== q.correctOption);
  const wrongChoice = mistake && state.firstAnswers?.[mistake.id];

  const attempts = Object.values(state.ledger);
  const correctCount = attempts.filter(calculatedHere).length;
  const pending = pendingPracticeItems(initialCurriculum, planningLedger, verified, exposed);

  const directives = useMemo(
    () =>
      computeSelfOptimizationDirectives({
        // An ungraded proof self-check is neither a wrong attempt nor an independent success.
        events: state.attemptEvents.filter(event => event.mathCorrect || event.masteryOutcome === "retry"),
        atoms: initialCurriculum.atoms,
        solidAtomIds: verified,
        theoremPeekCount: state.theoremPeekCount,
        disabledRules: new Set(state.disabledOptRules),
      }),
    [
      state.attemptEvents,
      verified,
      initialCurriculum.atoms,
      state.theoremPeekCount,
      state.disabledOptRules,
    ],
  );

  function handleDraft(id: string, patch: Partial<Math1Draft>) {
    const updatedAt = Date.now();
    setState(prev => {
      const current = prev.drafts?.[id];
      const draft = { answer: "", checked: [], assisted: false, ...current, ...patch, updatedAt };
      if (current?.assisted) draft.assisted = true;
      return { ...prev, drafts: { ...prev.drafts, [id]: draft } };
    });
  }

  function handleJumpToAtom(atomId: string) {
    setState((prev) => ({ ...prev, activeAtomId: atomId, activeTab: "knowledge" }));
  }

  function handleJumpToLearn(atomId: string, target?: Math1PracticeTarget) {
    const fromPractice = state.activeTab === "practice" && itemAtomId === atomId;
    const resumeId = target ? ("variantId" in target ? target.variantId : target.subpartId)
      : fromPractice ? itemId : state.practiceItemId;
    if (resumeId && (target || fromPractice)) handleDraft(resumeId, { assisted: true });
    setState(prev => ({
      ...prev, activeAtomId: atomId, activeTab: "learn",
      practiceItemId: resumeId,
      activeProblemId: target && "problemId" in target ? target.problemId : prev.activeProblemId,
    }));
  }

  function handleJumpToSubpart(problemId: string, subpartId?: string, pending = false) {
    setPendingOnly(pending);
    setResumeWriting(false);
    const nextId = subpartId ?? initialCurriculum.mockProblems.find(p => p.id === problemId)?.subparts[0]?.id;
    setState(prev => ({ ...prev, activeProblemId: problemId, practiceItemId: nextId, activeTab: "practice" }));
  }

  function handleJumpToVariant(variantId: string, pending = false) {
    setPendingOnly(pending);
    setResumeWriting(false);
    setState(prev => ({ ...prev, practiceItemId: variantId, activeTab: "practice" }));
  }

  function handlePractice(target: Math1PracticeTarget) {
    if ("variantId" in target) handleJumpToVariant(target.variantId);
    else handleJumpToSubpart(target.problemId, target.subpartId);
  }

  function handleTab(tab: SprintTab) {
    if (tab === "learn") return handleJumpToLearn(state.activeTab === "practice" ? itemAtomId : state.activeAtomId);
    if (state.activeTab === "practice") {
      if (tab === "theorems" || tab === "knowledge") handleDraft(itemId, { assisted: true });
    }
    setResumeWriting(false);
    setState(prev => ({ ...prev, activeTab: tab }));
  }

  function handleJumpToTheorem(_theoremId: string) {
    setState((prev) => ({ ...prev, activeTab: "theorems" }));
  }

  const activeAtomMeta =
    initialCurriculum.atoms.find(a => a.id === (state.activeTab === "practice" ? itemAtomId : state.activeAtomId)) ??
    initialCurriculum.atoms[0];
  const activeAtomLabel = activeAtomMeta
    ? `${activeAtomMeta.id} · ${activeAtomMeta.titleZh}`
    : initialCurriculum.courseTitleZh;

  if (topbarActionsRef) {
    topbarActionsRef.current = {
      selectTab: handleTab,
      goPractice: () => {
        const target =
          practiceForAtom(initialCurriculum, activeAtomMeta?.id ?? state.activeAtomId, planningLedger) ??
          practiceForAtom(initialCurriculum, activeAtomMeta?.id ?? state.activeAtomId);
        if (target) handlePractice(target);
        else handleTab("practice");
      },
      openSync: () => setSyncModalOpen(true),
      openAdapter: () => setAdapterOpen(true),
    };
  }

  useEffect(() => {
    onTopbarSnapshot?.({
      activeTab: state.activeTab,
      activeAtomLabel,
      correctCount,
      pendingCount: pending.length,
    });
  }, [onTopbarSnapshot, state.activeTab, activeAtomLabel, correctCount, pending.length]);

  const BodyTag = embedded ? "div" : "main";

  return (
    <div
      data-testid="math1-sprint-workspace"
      data-study-depth={studyDepth}
      className={embedded ? "text-text" : "min-h-dvh bg-studio-paper text-text"}
    >
      {/* Standalone keeps full header; embedded delegates tabs & utility triggers to UnifiedStudioShell + single host strip (ZERO stacked bars!) */}
      {!embedded ? (
      <div className="sticky top-0 z-30 border-b border-line-hair bg-studio-float backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-studio-pine text-studio-on-pine">
              <BookOpen className="h-3.5 w-3.5" />
            </span>
            <div className="leading-tight">
              <h1 className="font-serif text-sm font-semibold text-text">
                Math I 期末冲刺 · Units 7–12
              </h1>
              <p className="hidden text-[11px] text-text-3 lg:block">
                宣纸光学工作台 · 拓扑关联 × 公式精排 × 符号验算
              </p>
            </div>
          </div>

          <nav
            aria-label="冲刺视图切换"
            className="flex items-center gap-1 rounded-pill border border-line bg-studio-well p-0.5"
          >
            {OPTICAL_LENS_NAV.map((item) => {
              const Icon = item.icon;
              const active = state.activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleTab(item.id)}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs font-medium transition-opacity ${
                    active
                      ? "bg-studio-panel text-studio-pine shadow-studio-pill"
                      : "text-text-2 hover:text-text"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{item.label}</span>
                  <span className="sm:hidden">{item.shortLabel}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span
              title="本次计算与自检进度。独立掌握需 48 小时后无提示复测。"
              className="rounded-pill border border-line bg-studio-panel px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-2"
            >
              <span className="font-bold text-verified">本次算对 {correctCount}</span>
              <span className="mx-1 text-line-strong">/</span>
              <span className="font-bold text-warn">待复核 {pending.length}</span>
            </span>

            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className={`inline-flex min-h-8 items-center gap-1 rounded-pill border px-2.5 py-1 text-xs font-medium hover:opacity-85 ${
                syncStatus === "synced"
                  ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                  : syncStatus === "error"
                    ? "border-vermilion bg-studio-panel text-vermilion"
                    : "border-line bg-studio-panel text-text-2"
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {syncStatus === "synced"
                  ? "云端已同步"
                  : syncStatus === "syncing"
                    ? "同步中…"
                    : syncStatus === "error"
                      ? "同步重试"
                      : "云端同步"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setAdapterOpen(true)}
              className="inline-flex min-h-8 items-center gap-1 rounded-pill border border-studio-pine-border bg-studio-pine-soft px-2.5 py-1 text-xs font-medium text-studio-pine hover:opacity-85"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">投料自适配</span>
            </button>

            {onSwitchToV22Studio && (
              <button
                type="button"
                onClick={onSwitchToV22Studio}
                className="hidden rounded-md border border-line bg-studio-panel px-2.5 py-1.5 text-xs text-text-2 hover:text-text md:inline-flex"
              >
                深学活书台
              </button>
            )}

            <button
              type="button"
              aria-label={isDark ? "切换宣纸亮色" : "切换夜读暗色"}
              onClick={() => updatePreferences({ theme: isDark ? "light" : "dark" })}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-studio-panel text-text-2 hover:text-text"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>
      ) : null}

      <BodyTag className="px-4 pt-5 sm:px-6">
        {activeCompiledPack && (
          <div className="mb-6">
            <Math1CompiledPackPanel
              key={activeCompiledPack.pack.packId}
              pack={activeCompiledPack.pack}
              vaultToken={activeCompiledPack.vaultToken}
              onClose={() => setActiveCompiledPack(null)}
            />
          </div>
        )}
        {hydrated && <Math1ReviewPanel key={syncCode} state={state} curriculum={initialCurriculum}
          syncCode={syncCode} onPractice={handlePractice} onLearn={handleJumpToLearn} onReviews={setReviews} />}
        <details className="mx-auto mb-4 max-w-6xl rounded-md border border-line-hair bg-studio-well px-3.5 py-2 text-xs text-text-2 sm:hidden">
          <summary className="cursor-pointer font-medium text-vermilion">考场铁律（点击展开）</summary>
          <p className="mt-1.5 leading-relaxed">{initialCurriculum.examRuleWarningZh}</p>
        </details>
        <div className="mx-auto mb-5 hidden max-w-6xl rounded-md border border-line-hair bg-studio-well px-4 py-2 text-xs text-text-2 sm:block">
          <strong className="text-vermilion">考场铁律：</strong>
          {initialCurriculum.examRuleWarningZh}
        </div>

        {mistake && wrongChoice && (state.activeTab === "learn" || state.activeTab === "practice") && (
          <details className="mx-auto mb-4 max-w-6xl rounded-md bg-studio-well px-4 py-2 text-sm text-text-2">
            <summary className="cursor-pointer">{mistake.id} 首答 {wrongChoice.toUpperCase()} · 回看原题和错因</summary>
            <p className="mt-2">{mistake.promptEn}</p>
            <p className="mt-1 text-xs">{mistake.distractors[wrongChoice]}</p>
          </details>
        )}

        {state.activeTab === "diagnostic" && (
          <Math1DiagnosticPanel
            curriculum={initialCurriculum}
            answers={state.diagnosticAnswers}
            firstAnswers={state.firstAnswers ?? {}}
            submitted={state.diagnosticSubmitted}
            submittedPaper={state.submittedPaper}
            report={diagnosticReport}
            onSelectAnswer={(qId, opt) => setState(prev => {
              const answers = { ...prev.diagnosticAnswers, [qId]: opt };
              return prev.diagnosticSubmitted ? submitDiagnostic(prev, answers) : { ...prev, diagnosticAnswers: answers };
            })}
            onSubmit={finish => setState(prev => submitDiagnostic(prev, prev.diagnosticAnswers, finish))}
            onReset={() =>
              setState((prev) => ({
                ...prev,
                diagnosticAnswers: {},
                diagnosticSubmitted: false,
              }))
            }
            onJumpToAtom={handleJumpToAtom}
            onJumpToLearn={handleJumpToLearn}
            onPractice={handlePractice}
          />
        )}

        {state.activeTab === "knowledge" && (
          <Math1KnowledgePanel
            curriculum={initialCurriculum}
            activeAtomId={state.activeAtomId}
            ledger={planningLedger}
            diagnosticAnswers={state.firstAnswers ?? {}}
            diagnosticSubmitted={state.diagnosticSubmitted}
            weakAtomIds={weakAtomIds}
            strongAtomIds={strongAtomIds}
            verified={verified}
            onSelectAtom={(atomId) => setState((prev) => ({ ...prev, activeAtomId: atomId }))}
            onJumpToLearn={handleJumpToLearn}
            onJumpToSubpart={handleJumpToSubpart}
            onJumpToVariant={handleJumpToVariant}
            onJumpToTheorem={handleJumpToTheorem}
          />
        )}

        {state.activeTab === "learn" && (
          <Math1LearnPanel
            key={state.activeAtomId}
            resumeItemId={itemAtomId === state.activeAtomId ? state.practiceItemId : undefined}
            onResume={() => {
              handleDraft(itemId, { assisted: true });
              setResumeWriting(true);
              setState(prev => ({ ...prev, activeTab: "practice" }));
            }}
            curriculum={initialCurriculum}
            activeAtomId={state.activeAtomId}
            studyDepth={studyDepth}
            onChangeStudyDepth={onChangeStudyDepth}
            ledger={planningLedger}
            weakAtomIds={weakAtomIds}
            strongAtomIds={strongAtomIds}
            verified={verified}
            completedLessonIds={state.completedLessonIds}
            progress={state.lessons?.[state.activeAtomId]}
            liveModelReady={liveModelReady}
            onSelectAtom={handleJumpToLearn}
            onProgress={(progress, completed) => {
              const id = state.activeAtomId;
              setState(prev => ({
                ...prev, lessons: { ...prev.lessons, [id]: progress },
                completedLessonIds: !progress.picked ? prev.completedLessonIds : completed
                  ? [...new Set([...prev.completedLessonIds, id])] : prev.completedLessonIds.filter(item => item !== id),
              }));
            }}
            onPractice={target => {
              handleDraft("variantId" in target ? target.variantId : target.subpartId, { assisted: true });
              handlePractice(target);
            }}
          />
        )}

        {state.activeTab === "practice" && (
          <Math1PracticePanel
            key={itemId}
            curriculum={initialCurriculum}
            studyDepth={studyDepth}
            onChangeStudyDepth={onChangeStudyDepth}
            activeProblemId={activeProblem.id}
            activeSubpartId={activeSub.id}
            activeVariantId={activeVariant?.id}
            pendingOnly={pendingOnly && pending.length > 0}
            pending={pending}
            taught={exposed.has(itemId)}
            resumeWriting={resumeWriting}
            nextTarget={state.ledger[itemId]?.usedHint ? nextForTopic ?? nextInPlan : nextInPlan ?? nextForTopic}
            onPractice={handlePractice}
            draft={state.drafts?.[itemId]}
            onDraft={(patch) => handleDraft(itemId, patch)}
            ledger={state.ledger}
            directives={directives}
            pinTheoremDrawer={state.pinTheoremDrawer}
            liveModelReady={liveModelReady}
            onSelectProblem={handleJumpToSubpart}
            onSelectVariant={handleJumpToVariant}
            onRecordResult={(record, answer) => setState(prev => recordPractice(prev, record, answer))}
            onTheoremPeek={() =>
              setState((prev) => ({ ...prev, theoremPeekCount: prev.theoremPeekCount + 1 }))
            }
            onTogglePinTheorem={() =>
              setState((prev) => ({ ...prev, pinTheoremDrawer: !prev.pinTheoremDrawer }))
            }
            onDisableOptRule={(ruleId) =>
              setState((prev) => ({
                ...prev,
                disabledOptRules: prev.disabledOptRules.includes(ruleId)
                  ? prev.disabledOptRules
                  : [...prev.disabledOptRules, ruleId],
              }))
            }
            onJumpToAtom={atomId => {
              handleDraft(itemId, { assisted: true });
              handleJumpToAtom(atomId);
            }}
            onJumpToLearn={handleJumpToLearn}
          />
        )}

        {state.activeTab === "theorems" && (
          <Math1TheoremVault
            curriculum={initialCurriculum}
            memorizedIds={state.memorizedTheoremIds}
            onToggleMemorized={(id) =>
              setState((prev) => {
                const exists = prev.memorizedTheoremIds.includes(id);
                return {
                  ...prev,
                  memorizedTheoremIds: exists
                    ? prev.memorizedTheoremIds.filter((x) => x !== id)
                    : [...prev.memorizedTheoremIds, id],
                };
              })
            }
            onJumpToAtom={handleJumpToAtom}
          />
        )}
      </BodyTag>

      <Math1MaterialAdapterDrawer
        open={adapterOpen}
        curriculum={initialCurriculum}
        onClose={() => setAdapterOpen(false)}
        onJumpToAtom={handleJumpToAtom}
        onSwitchToV22Studio={onSwitchToV22Studio}
        onLoadCompiledPack={(pack, vaultToken) => setActiveCompiledPack({ pack, vaultToken })}
      />

      <Math1CloudSyncModal
        open={syncModalOpen}
        syncCode={syncCode}
        syncMode={syncMode}
        status={syncStatus}
        lastSyncedAt={lastSyncedAt}
        errorMessage={syncError}
        currentState={state}
        onClose={() => setSyncModalOpen(false)}
        onApplySyncCode={handleApplySyncCode}
        onClearSyncCode={handleClearSyncCode}
        onForceSyncNow={() => pullFromCloud(syncCode, true)}
        onImportJson={(imported) => {
          const merged = mergeMath1SprintStates(stateRef.current, math1PersistedStateSchema.parse(imported));
          setState(merged);
          saveMath1SprintState(merged);
        }}
      />
    </div>
  );
}
