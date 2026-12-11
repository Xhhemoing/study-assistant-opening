"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpen, Compass, GraduationCap, Moon, ScrollText, Sun, Target, Wand2 } from "lucide-react";
import {
  computeSelfOptimizationDirectives,
  type SelfOptAttemptEvent,
} from "@aistudy/domain";
import { useAppearancePreferences } from "../../settings/appearance-preferences";
import {
  computeMath1DiagnosticReport,
  createInitialMath1SprintState,
  loadMath1SprintState,
  saveMath1SprintState,
  type Math1SprintPersistedState,
} from "../math1-exam-store";
import type { Math1CurriculumPayload, Math1LedgerRecord } from "../math1-exam-types";
import { Math1DiagnosticPanel } from "./math1-diagnostic-panel";
import { Math1KnowledgePanel } from "./math1-knowledge-panel";
import { Math1LearnPanel } from "./math1-learn-panel";
import { Math1MaterialAdapterDrawer } from "./math1-material-adapter-drawer";
import { Math1PracticePanel } from "./math1-practice-panel";
import { Math1TheoremVault } from "./math1-theorem-vault";

export type Math1SprintWorkspaceProps = {
  initialCurriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  onSwitchToV22Studio?: () => void;
};

type SprintTab = Math1SprintPersistedState["activeTab"];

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
}: Math1SprintWorkspaceProps) {
  const { resolvedTheme, updatePreferences } = useAppearancePreferences();
  const isDark = resolvedTheme === "dark";

  const defaultAtom = initialCurriculum.atoms[0]?.id ?? "A01";
  const defaultProblem = initialCurriculum.mockProblems[0]?.id ?? "P1";

  const [state, setState] = useState<Math1SprintPersistedState>(() =>
    createInitialMath1SprintState(defaultAtom, defaultProblem),
  );
  const [activeSubpartId, setActiveSubpartId] = useState<string | null>(null);
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null);
  const [practiceMode, setPracticeMode] = useState<"mock" | "variants" | "hollow_only">("mock");
  const [adapterOpen, setAdapterOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setState(loadMath1SprintState(defaultAtom, defaultProblem));
    setHydrated(true);
  }, [defaultAtom, defaultProblem]);

  useEffect(() => {
    if (!hydrated) return;
    saveMath1SprintState(state);
  }, [hydrated, state]);

  const diagnosticReport = useMemo(() => {
    if (!state.diagnosticSubmitted) return null;
    return computeMath1DiagnosticReport(initialCurriculum, state.diagnosticAnswers);
  }, [initialCurriculum, state.diagnosticAnswers, state.diagnosticSubmitted]);

  const weakAtomIds = useMemo(
    () => new Set(diagnosticReport?.weakAtomIds ?? []),
    [diagnosticReport],
  );
  const strongAtomIds = useMemo(
    () => new Set(diagnosticReport?.strongAtomIds ?? []),
    [diagnosticReport],
  );

  const solidCount = useMemo(
    () => Object.values(state.ledger).filter((r) => r.outcome === "solid").length,
    [state.ledger],
  );
  const hollowCount = useMemo(
    () => Object.values(state.ledger).filter((r) => r.outcome === "hollow").length,
    [state.ledger],
  );
  const totalPracticeItems = useMemo(
    () =>
      initialCurriculum.mockProblems.reduce((acc, p) => acc + p.subparts.length, 0) +
      initialCurriculum.variantProblems.length,
    [initialCurriculum],
  );

  const solidAtomIds = useMemo(
    () =>
      new Set(
        Object.values(state.ledger)
          .filter((r) => r.outcome === "solid")
          .map((r) => r.atomId),
      ),
    [state.ledger],
  );

  const directives = useMemo(
    () =>
      computeSelfOptimizationDirectives({
        events: state.attemptEvents,
        atoms: initialCurriculum.atoms,
        solidAtomIds,
        theoremPeekCount: state.theoremPeekCount,
        disabledRules: new Set(state.disabledOptRules),
      }),
    [
      state.attemptEvents,
      initialCurriculum.atoms,
      solidAtomIds,
      state.theoremPeekCount,
      state.disabledOptRules,
    ],
  );

  function handleRecordAttemptEvent(event: SelfOptAttemptEvent) {
    setState((prev) => ({
      ...prev,
      attemptEvents: [...prev.attemptEvents, event].slice(-40),
    }));
  }

  function handleRecordResult(record: Math1LedgerRecord, event: SelfOptAttemptEvent) {
    setState((prev) => ({
      ...prev,
      attemptEvents: [...prev.attemptEvents, event].slice(-40),
      ledger: {
        ...prev.ledger,
        [record.itemId]:
          prev.ledger[record.itemId]?.outcome === "solid" ? prev.ledger[record.itemId]! : record,
      },
    }));
  }

  function handleJumpToAtom(atomId: string) {
    setState((prev) => ({ ...prev, activeAtomId: atomId, activeTab: "knowledge" }));
  }

  function handleJumpToLearn(atomId: string) {
    setState((prev) => ({ ...prev, activeAtomId: atomId, activeTab: "learn" }));
  }

  function handleJumpToSubpart(problemId: string, subpartId?: string) {
    setPracticeMode("mock");
    setActiveSubpartId(subpartId ?? null);
    setState((prev) => ({ ...prev, activeProblemId: problemId, activeTab: "practice" }));
  }

  function handleJumpToVariant(variantId: string) {
    setPracticeMode("variants");
    setActiveVariantId(variantId);
    setState((prev) => ({ ...prev, activeTab: "practice" }));
  }

  function handleJumpToTheorem(_theoremId: string) {
    setState((prev) => ({ ...prev, activeTab: "theorems" }));
  }

  return (
    <div
      data-testid="math1-sprint-workspace"
      className="min-h-screen bg-studio-paper text-text"
    >
      {/* V22 Kyoto Warm Xuan 44px Single Optical Vernier Topbar */}
      <header className="sticky top-0 z-30 border-b border-line-hair bg-studio-float backdrop-blur-md">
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
                V22 宣纸光学工作台 · 拓扑关联 × KaTeX 精排 × 符号验算
              </p>
            </div>
          </div>

          <nav
            aria-label="光学缩放视图切换"
            className="flex items-center gap-1 rounded-pill border border-line bg-studio-well p-0.5"
          >
            {OPTICAL_LENS_NAV.map((item) => {
              const Icon = item.icon;
              const active = state.activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setState((prev) => ({ ...prev, activeTab: item.id }))}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs font-medium transition-opacity ${
                    active
                      ? "bg-studio-panel text-studio-pine shadow-studio-pill"
                      : "text-text-2 hover:text-text"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden font-mono text-[10px] text-text-3 xl:inline">
                    {item.scale}
                  </span>
                  <span className="hidden sm:inline">{item.label}</span>
                  <span className="sm:hidden">{item.shortLabel}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span
              title="实心章 ● = 无提示独立通过验算与前提自检；空心环 ○ = 受助通关或待补前提"
              className="rounded-pill border border-line bg-studio-panel px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-2"
            >
              <span className="font-bold text-verified">● {solidCount}</span>
              <span className="mx-1 text-line-strong">/</span>
              <span className="font-bold text-warn">○ {hollowCount}</span>
              <span className="ml-1 hidden text-text-3 sm:inline">({totalPracticeItems})</span>
            </span>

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
                V22 自由探索台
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
      </header>

      <main className="px-4 pt-5 sm:px-6">
        <div className="mx-auto mb-5 max-w-6xl rounded-md border border-line-hair bg-studio-well px-4 py-2 text-xs text-text-2">
          <strong className="text-vermilion">考场铁律：</strong>
          {initialCurriculum.examRuleWarningZh}
        </div>

        {state.activeTab === "diagnostic" && (
          <Math1DiagnosticPanel
            curriculum={initialCurriculum}
            answers={state.diagnosticAnswers}
            submitted={state.diagnosticSubmitted}
            report={diagnosticReport}
            onSelectAnswer={(qId, opt) =>
              setState((prev) => ({
                ...prev,
                diagnosticAnswers: { ...prev.diagnosticAnswers, [qId]: opt },
              }))
            }
            onSubmit={() => setState((prev) => ({ ...prev, diagnosticSubmitted: true }))}
            onReset={() =>
              setState((prev) => ({
                ...prev,
                diagnosticAnswers: {},
                diagnosticSubmitted: false,
              }))
            }
            onJumpToAtom={handleJumpToAtom}
            onJumpToLearn={handleJumpToLearn}
            onJumpToProblem={(pid) => handleJumpToSubpart(pid)}
          />
        )}

        {state.activeTab === "knowledge" && (
          <Math1KnowledgePanel
            curriculum={initialCurriculum}
            activeAtomId={state.activeAtomId}
            ledger={state.ledger}
            diagnosticAnswers={state.diagnosticAnswers}
            diagnosticSubmitted={state.diagnosticSubmitted}
            weakAtomIds={weakAtomIds}
            strongAtomIds={strongAtomIds}
            onSelectAtom={(atomId) => setState((prev) => ({ ...prev, activeAtomId: atomId }))}
            onJumpToLearn={handleJumpToLearn}
            onJumpToSubpart={handleJumpToSubpart}
            onJumpToVariant={handleJumpToVariant}
            onJumpToTheorem={handleJumpToTheorem}
          />
        )}

        {state.activeTab === "learn" && (
          <Math1LearnPanel
            curriculum={initialCurriculum}
            activeAtomId={state.activeAtomId}
            ledger={state.ledger}
            weakAtomIds={weakAtomIds}
            strongAtomIds={strongAtomIds}
            completedLessonIds={state.completedLessonIds}
            liveModelReady={liveModelReady}
            onSelectAtom={(atomId) => setState((prev) => ({ ...prev, activeAtomId: atomId }))}
            onMarkLessonComplete={(atomId) =>
              setState((prev) => ({
                ...prev,
                completedLessonIds: prev.completedLessonIds.includes(atomId)
                  ? prev.completedLessonIds
                  : [...prev.completedLessonIds, atomId],
              }))
            }
            onJumpToProblem={(pid) => handleJumpToSubpart(pid)}
          />
        )}

        {state.activeTab === "practice" && (
          <Math1PracticePanel
            curriculum={initialCurriculum}
            activeProblemId={state.activeProblemId}
            activeSubpartId={activeSubpartId}
            activeVariantId={activeVariantId}
            initialMode={practiceMode}
            ledger={state.ledger}
            directives={directives}
            pinTheoremDrawer={state.pinTheoremDrawer}
            liveModelReady={liveModelReady}
            onSelectProblem={(problemId, subpartId) => {
              setActiveSubpartId(subpartId ?? null);
              setState((prev) => ({ ...prev, activeProblemId: problemId }));
            }}
            onRecordResult={handleRecordResult}
            onRecordAttemptEvent={handleRecordAttemptEvent}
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
            onJumpToAtom={handleJumpToAtom}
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
      </main>

      <Math1MaterialAdapterDrawer
        open={adapterOpen}
        curriculum={initialCurriculum}
        onClose={() => setAdapterOpen(false)}
        onJumpToAtom={handleJumpToAtom}
        onSwitchToV22Studio={onSwitchToV22Studio}
      />
    </div>
  );
}
