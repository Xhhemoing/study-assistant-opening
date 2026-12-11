"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpen, Compass, GraduationCap, Moon, ScrollText, Sun, Target } from "lucide-react";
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
import { Math1PracticePanel } from "./math1-practice-panel";
import { Math1TheoremVault } from "./math1-theorem-vault";

export type Math1SprintWorkspaceProps = {
  initialCurriculum: Math1CurriculumPayload;
  liveModelReady: boolean;
  onSwitchToV22Studio?: () => void;
};

type SprintTab = Math1SprintPersistedState["activeTab"];

const NAV_ITEMS: readonly Readonly<{
  id: SprintTab;
  label: string;
  shortLabel: string;
  icon: typeof Target;
}>[] = [
  { id: "diagnostic", label: "① 极速定位", shortLabel: "定位", icon: Target },
  { id: "knowledge", label: "② 知识星图", shortLabel: "星图", icon: Compass },
  { id: "practice", label: "③ 真题与变式", shortLabel: "实战", icon: GraduationCap },
  { id: "theorems", label: "④ 必背定理库", shortLabel: "定理", icon: ScrollText },
];

export function Math1SprintWorkspace({
  initialCurriculum,
  liveModelReady,
  onSwitchToV22Studio,
}: Math1SprintWorkspaceProps) {
  const { resolvedTheme, updatePreferences } = useAppearancePreferences();
  const isDark = resolvedTheme === "dark";

  const defaultAtom = initialCurriculum.atoms[0]?.id ?? "atom-u7-gradient";
  const defaultProblem = initialCurriculum.mockProblems[0]?.id ?? "p1";

  const [state, setState] = useState<Math1SprintPersistedState>(() =>
    createInitialMath1SprintState(defaultAtom, defaultProblem),
  );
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

  function handleRecordResult(record: Math1LedgerRecord) {
    setState((prev) => ({
      ...prev,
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

  function handleJumpToProblem(problemId: string) {
    setState((prev) => ({ ...prev, activeProblemId: problemId, activeTab: "practice" }));
  }

  return (
    <div
      data-testid="math1-sprint-workspace"
      className="min-h-screen bg-studio-paper text-text"
    >
      <header className="sticky top-0 z-30 border-b border-line bg-studio-float backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-studio-pine text-studio-on-pine">
              <BookOpen className="h-4 w-4" />
            </span>
            <div>
              <h1 className="font-serif text-sm font-semibold leading-tight text-text sm:text-base">
                {initialCurriculum.courseTitleZh}
              </h1>
              <p className="hidden text-[11px] text-text-3 sm:block">
                {initialCurriculum.courseTitleEn} · 双模拟卷深度解析与高分冲刺台
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-pill border border-line bg-studio-well p-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = state.activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setState((prev) => ({ ...prev, activeTab: item.id }))}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-medium transition-opacity ${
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
              title="实心章 ● = 无提示独立通过验算与前提自检；空心环 ○ = 受助通关或待补前提"
              className="rounded-pill border border-line bg-studio-panel px-2.5 py-1 font-mono text-[11px] tabular-nums text-text-2"
            >
              <span className="font-bold text-verified">● {solidCount}</span>
              <span className="mx-1.5 text-line-strong">/</span>
              <span className="font-bold text-warn">○ {hollowCount}</span>
              <span className="ml-1 text-text-3">({totalPracticeItems} 项)</span>
            </span>

            {onSwitchToV22Studio && (
              <button
                type="button"
                onClick={onSwitchToV22Studio}
                className="hidden rounded-md border border-line bg-studio-panel px-2.5 py-1.5 text-xs text-text-2 hover:text-text md:inline-flex"
              >
                通用学习台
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
        <div className="mx-auto mb-5 max-w-6xl rounded-md border border-line bg-studio-well px-4 py-2 text-xs text-text-2">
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
            onJumpToProblem={handleJumpToProblem}
          />
        )}

        {state.activeTab === "knowledge" && (
          <Math1KnowledgePanel
            curriculum={initialCurriculum}
            activeAtomId={state.activeAtomId}
            ledger={state.ledger}
            weakAtomIds={weakAtomIds}
            strongAtomIds={strongAtomIds}
            onSelectAtom={(atomId) => setState((prev) => ({ ...prev, activeAtomId: atomId }))}
            onJumpToProblem={handleJumpToProblem}
          />
        )}

        {state.activeTab === "practice" && (
          <Math1PracticePanel
            curriculum={initialCurriculum}
            activeProblemId={state.activeProblemId}
            ledger={state.ledger}
            liveModelReady={liveModelReady}
            onSelectProblem={(problemId) =>
              setState((prev) => ({ ...prev, activeProblemId: problemId }))
            }
            onRecordResult={handleRecordResult}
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
    </div>
  );
}
