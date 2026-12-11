"use client";

import { useState } from "react";
import { ArrowRight, BookOpen, ShieldAlert, Sparkles } from "lucide-react";
import { resolveAtomMastery } from "../math1-exam-store";
import type {
  Math1CurriculumPayload,
  Math1LedgerRecord,
} from "../math1-exam-types";

export type Math1KnowledgePanelProps = {
  curriculum: Math1CurriculumPayload;
  activeAtomId: string;
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  weakAtomIds: ReadonlySet<string>;
  strongAtomIds: ReadonlySet<string>;
  onSelectAtom: (atomId: string) => void;
  onJumpToProblem: (problemId: string) => void;
};

type AngleKey = "intuition" | "formal" | "mistake" | "examStrategy";

const ANGLE_TABS: readonly Readonly<{ key: AngleKey; label: string }>[] = [
  { key: "intuition", label: "几何与物理直觉" },
  { key: "formal", label: "严密形式与证明" },
  { key: "mistake", label: "高频失分陷阱" },
  { key: "examStrategy", label: "考场 2 分拿满话术" },
];

function masteryBadge(status: "solid" | "hollow" | "weak" | "unseen") {
  if (status === "solid") {
    return { symbol: "●", label: "独立掌握", cls: "bg-verified-soft text-verified" };
  }
  if (status === "hollow") {
    return { symbol: "○", label: "已触达/待盲测", cls: "bg-warn-soft text-warn" };
  }
  if (status === "weak") {
    return { symbol: "!", label: "诊断薄弱", cls: "bg-vermilion-soft text-vermilion" };
  }
  return { symbol: "·", label: "未检视", cls: "bg-studio-well text-text-3" };
}

export function Math1KnowledgePanel({
  curriculum,
  activeAtomId,
  ledger,
  weakAtomIds,
  strongAtomIds,
  onSelectAtom,
  onJumpToProblem,
}: Math1KnowledgePanelProps) {
  const [angle, setAngle] = useState<AngleKey>("intuition");
  const activeAtom =
    curriculum.atoms.find((a) => a.id === activeAtomId) ?? curriculum.atoms[0]!;
  const activeStatus = resolveAtomMastery(
    activeAtom.id,
    ledger,
    weakAtomIds,
    strongAtomIds,
  );
  const badge = masteryBadge(activeStatus);

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-5 pb-10 lg:grid-cols-[310px_1fr]">
      <aside className="rounded-card border border-line bg-studio-panel p-4 shadow-studio-card">
        <div className="mb-3 flex items-center justify-between border-b border-line pb-2.5">
          <span className="font-serif text-sm font-semibold text-text">
            Units 7–12 知识星图
          </span>
          <span className="text-[11px] tabular-nums text-text-3">
            {curriculum.atoms.length} 核心原子
          </span>
        </div>

        <div className="space-y-4">
          {curriculum.topics.map((topic) => {
            const topicAtoms = curriculum.atoms.filter((a) => a.topicId === topic.id);
            return (
              <div key={topic.id} className="space-y-1.5">
                <p className="text-[11px] font-semibold tracking-wide text-text-3 uppercase">
                  {topic.units} · {topic.titleZh}
                </p>
                <div className="space-y-1">
                  {topicAtoms.map((atom) => {
                    const st = resolveAtomMastery(
                      atom.id,
                      ledger,
                      weakAtomIds,
                      strongAtomIds,
                    );
                    const b = masteryBadge(st);
                    const selected = atom.id === activeAtom.id;
                    return (
                      <button
                        key={atom.id}
                        type="button"
                        onClick={() => onSelectAtom(atom.id)}
                        className={`flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-opacity ${
                          selected
                            ? "border-studio-pine-border bg-studio-pine-soft font-semibold text-studio-pine"
                            : "border-transparent bg-studio-paper text-text hover:border-line"
                        }`}
                      >
                        <span className="truncate">{atom.titleZh}</span>
                        <span
                          className={`shrink-0 rounded-pill px-1.5 py-0.5 font-mono text-[10px] font-bold ${b.cls}`}
                        >
                          {b.symbol}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      <article className="flex flex-col gap-5 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="max-w-[64ch]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-3">
              <span className="font-mono font-medium text-indigo">{activeAtom.unit}</span>
              <span>·</span>
              <span>{activeAtom.topicLabel}</span>
              <span className={`rounded-pill px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                {badge.symbol} {badge.label}
              </span>
            </div>
            <h2 className="mt-1.5 font-serif text-xl font-semibold text-text">
              {activeAtom.titleZh}
            </h2>
            <p className="text-xs text-text-3">
              {activeAtom.titleEn} · 考分占比：{activeAtom.examPointsHint}
            </p>
          </div>

          {activeAtom.linkedProblemIds.length > 0 && (
            <button
              type="button"
              onClick={() => onJumpToProblem(activeAtom.linkedProblemIds[0]!)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-studio-pine px-3.5 py-1.5 text-xs font-semibold text-studio-on-pine transition-opacity hover:opacity-90"
            >
              直练本考点真题与变式
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </header>

        <section className="rounded-md border-l-2 border-studio-pine bg-studio-well px-4 py-3">
          <p className="text-[11px] font-semibold text-studio-pine">核心公式与主定理</p>
          <p className="mt-1 font-math text-[15px] font-medium text-text">
            {activeAtom.coreFormula}
          </p>
          <p className="mt-2 border-t border-line-hair pt-2 font-math text-xs leading-relaxed text-text-2">
            {activeAtom.theoremStatementEn}
          </p>
        </section>

        <section className="space-y-2.5">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="考点四角度解析">
            {ANGLE_TABS.map((tab) => {
              const active = angle === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setAngle(tab.key)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 py-1 text-xs font-medium ${
                    active
                      ? "border-studio-pine bg-studio-pine text-studio-on-pine"
                      : "border-line bg-studio-paper text-text-2 hover:border-line-strong"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="max-w-[64ch] rounded-md border border-line bg-studio-paper p-4 text-sm leading-relaxed text-text">
            {activeAtom.fourAngles[angle]}
          </div>
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-md border border-line bg-studio-paper p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-indigo">
              <BookOpen className="h-3.5 w-3.5" />
              考场必写前提清单（Justify Checklist）
            </p>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-text-2">
              {activeAtom.hypothesesChecklist.map((item, i) => (
                <li key={i} className="flex gap-2">
                  <span className="font-mono text-indigo">{i + 1}.</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-md border border-line bg-vermilion-wash p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-vermilion">
              <ShieldAlert className="h-3.5 w-3.5" />
              最致命失分陷阱（考前必排雷）
            </p>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-text-2">
              {activeAtom.commonTraps.map((trap, i) => (
                <li key={i} className="flex gap-2">
                  <span className="font-mono text-vermilion">!</span>
                  <span>{trap}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {activeAtom.prerequisites.length > 0 && (
          <footer className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-text-3">
            <span>前置依赖考点：</span>
            {activeAtom.prerequisites.map((preId) => {
              const pre = curriculum.atoms.find((a) => a.id === preId);
              if (!pre) return null;
              return (
                <button
                  key={pre.id}
                  type="button"
                  onClick={() => onSelectAtom(pre.id)}
                  className="rounded-pill border border-line bg-studio-paper px-2.5 py-0.5 text-text-2 hover:border-studio-pine-border hover:text-studio-pine"
                >
                  ← {pre.titleZh}
                </button>
              );
            })}
          </footer>
        )}
      </article>
    </div>
  );
}
