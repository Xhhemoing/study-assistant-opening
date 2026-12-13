"use client";

import { useMemo, useState } from "react";
import { ArrowLeftRight, ArrowRight, BookOpen, ScrollText, ShieldAlert, Sparkles, X } from "lucide-react";
import { resolveAtomMastery } from "../math1-exam-store";
import type {
  Math1CurriculumPayload,
  Math1LedgerRecord,
} from "../math1-exam-types";
import { Math1ConstellationGraph } from "./math1-constellation-graph";
import { MathFormulaBlock, MathProse } from "./math1-formula-text";

export type Math1KnowledgePanelProps = {
  curriculum: Math1CurriculumPayload;
  activeAtomId: string;
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  diagnosticAnswers: Readonly<Record<string, "a" | "b" | "c" | "d">>;
  diagnosticSubmitted: boolean;
  weakAtomIds: ReadonlySet<string>;
  strongAtomIds: ReadonlySet<string>;
  verified: ReadonlySet<string>;
  onSelectAtom: (atomId: string) => void;
  onJumpToLearn: (atomId: string) => void;
  onJumpToSubpart: (problemId: string, subpartId?: string) => void;
  onJumpToVariant: (variantId: string) => void;
  onJumpToTheorem: (theoremId: string) => void;
};

type AngleKey = "intuition" | "formal" | "mistake" | "examStrategy";

const ANGLE_TABS: readonly Readonly<{ key: AngleKey; label: string }>[] = [
  { key: "intuition", label: "几何与物理直觉" },
  { key: "formal", label: "严密形式与证明" },
  { key: "mistake", label: "高频失分陷阱" },
  { key: "examStrategy", label: "考场 2 分拿满话术" },
];

function masteryBadge(status: "solid" | "hollow" | "weak" | "unseen") {
  if (status === "solid") return { symbol: "●", label: "已通过独立复测", cls: "bg-verified-soft text-verified" };
  if (status === "hollow") return { symbol: "○", label: "已练习 · 待复测", cls: "bg-warn-soft text-warn" };
  if (status === "weak") return { symbol: "!", label: "诊断薄弱", cls: "bg-vermilion-soft text-vermilion" };
  return { symbol: "·", label: "未检视", cls: "bg-studio-well text-text-3" };
}

export function Math1KnowledgePanel({
  curriculum,
  activeAtomId,
  ledger,
  diagnosticAnswers,
  diagnosticSubmitted,
  weakAtomIds,
  strongAtomIds,
  verified,
  onSelectAtom,
  onJumpToLearn,
  onJumpToSubpart,
  onJumpToVariant,
  onJumpToTheorem,
}: Math1KnowledgePanelProps) {
  const [angle, setAngle] = useState<AngleKey>("intuition");
  const [compareAtomId, setCompareAtomId] = useState<string | null>(null);

  const activeAtom =
    curriculum.atoms.find((a) => a.id === activeAtomId) ?? curriculum.atoms[0]!;
  const compareAtom = compareAtomId
    ? curriculum.atoms.find((a) => a.id === compareAtomId) ?? null
    : null;

  const activeStatus = resolveAtomMastery(activeAtom.id, ledger, weakAtomIds, strongAtomIds, verified);
  const badge = masteryBadge(activeStatus);

  // Full bi-directional cross-linked assets for activeAtom
  const linkedAssets = useMemo(() => {
    const subparts = curriculum.mockProblems.flatMap((p) =>
      p.subparts
        .filter((s) => s.atomId === activeAtom.id || activeAtom.linkedSubpartIds.includes(s.id))
        .map((s) => ({ problem: p, subpart: s })),
    );
    const variants = curriculum.variantProblems.filter((v) => v.linkedAtomId === activeAtom.id);
    const diagnostics = curriculum.diagnosticQuestions.filter((q) => q.atomId === activeAtom.id);
    const theorems = curriculum.theoremVault.filter((th) => th.atomId === activeAtom.id);
    const downstream = curriculum.atoms.filter((a) => a.prerequisites.includes(activeAtom.id));
    const upstream = activeAtom.prerequisites
      .map((id) => curriculum.atoms.find((a) => a.id === id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    return { subparts, variants, diagnostics, theorems, upstream, downstream };
  }, [curriculum, activeAtom]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-10">
      <Math1ConstellationGraph
        curriculum={curriculum}
        activeAtomId={activeAtom.id}
        compareAtomId={compareAtomId}
        ledger={ledger}
        weakAtomIds={weakAtomIds}
        strongAtomIds={strongAtomIds}
        verified={verified}
        onSelectAtom={onSelectAtom}
        onSetCompareAtom={setCompareAtomId}
      />

      {compareAtom ? (
        <section
          data-testid="math1-compare-view"
          className="rounded-card border border-indigo bg-studio-panel p-5 shadow-studio-card"
        >
          <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-indigo" />
              <h2 className="font-serif text-base font-semibold text-text">
                双考点并排辨析：{activeAtom.id} {activeAtom.titleZh} ⇄ {compareAtom.id} {compareAtom.titleZh}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setCompareAtomId(null)}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-studio-paper px-2.5 py-1 text-xs text-text-2 hover:text-text"
            >
              <X className="h-3.5 w-3.5" />
              返回单点深研
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {[activeAtom, compareAtom].map((atom) => (
              <div
                key={atom.id}
                className="flex flex-col gap-3 rounded-md border border-line bg-studio-paper p-4"
              >
                <div>
                  <span className="font-mono text-[11px] font-semibold text-indigo">
                    {atom.id} · {atom.unit}
                  </span>
                  <h3 className="mt-0.5 font-serif text-base font-semibold text-text">
                    {atom.titleZh}
                  </h3>
                  <p className="text-xs text-text-3">{atom.titleEn}</p>
                </div>
                <div className="rounded-sm bg-studio-well px-3 py-2 text-xs">
                  <MathFormulaBlock formula={atom.coreFormula} />
                </div>
                <div className="text-xs leading-relaxed text-text-2">
                  <strong className="text-text">核心适用前提：</strong>
                  <ul className="mt-1 space-y-1">
                    {atom.hypothesesChecklist.map((h, i) => (
                      <li key={i}>• {h}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-sm bg-vermilion-wash px-3 py-2 text-xs text-vermilion">
                  <strong>最易混淆陷阱：</strong>
                  {atom.commonTraps[0]}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <article className="flex flex-col gap-5 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-6">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div className="max-w-[64ch]">
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-3">
                  <span className="font-mono font-semibold text-indigo">
                    {activeAtom.id} · {activeAtom.unit}
                  </span>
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
                  {activeAtom.titleEn} · {activeAtom.examPointsHint}
                </p>
              </div>
            </header>

            <section className="rounded-md border-l-2 border-studio-pine bg-studio-well px-4 py-3.5">
              <p className="text-[11px] font-semibold text-studio-pine">核心公式与主定理（KaTeX 精排）</p>
              <div className="mt-1.5 text-[15px] text-text">
                <MathFormulaBlock formula={activeAtom.coreFormula} />
              </div>
              <p className="mt-2.5 border-t border-line-hair pt-2 text-xs leading-relaxed text-text-2">
                <MathProse text={activeAtom.theoremStatementEn} />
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
                <MathProse text={activeAtom.fourAngles[angle]} />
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
                      <MathProse text={item} />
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
                      <MathProse text={trap} />
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </article>

          {/* Right cross-link hub: connects atom -> mock subparts, variants, MCQs, theorems, prereqs */}
          <aside className="flex flex-col gap-4 rounded-card border border-line bg-studio-panel p-4 shadow-studio-card">
            <h3 className="border-b border-line-hair pb-2 font-serif text-sm font-semibold text-text">
              本考点全维度关联
            </h3>

            <button
              type="button"
              onClick={() => onJumpToLearn(activeAtom.id)}
              className="flex w-full items-center justify-between gap-2 rounded-md bg-studio-pine px-3.5 py-2.5 text-left text-xs font-semibold text-studio-on-pine hover:opacity-90"
            >
              <span className="flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5" />
                这块还不熟？进入 5 分钟精讲学习课
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>

            {/* Upstream & Downstream links */}
            <div className="space-y-2 text-xs">
              {linkedAssets.upstream.length > 0 && (
                <div>
                  <p className="mb-1 text-[11px] font-medium text-indigo">← 卡壳先补上游前置</p>
                  <div className="flex flex-wrap gap-1.5">
                    {linkedAssets.upstream.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => onSelectAtom(u.id)}
                        className="rounded-pill border border-line bg-studio-paper px-2.5 py-1 text-[11px] text-text-2 hover:border-indigo hover:text-indigo"
                      >
                        {u.id} {u.titleZh}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {linkedAssets.downstream.length > 0 && (
                <div>
                  <p className="mb-1 text-[11px] font-medium text-warn">→ 掌握后解锁下游考点</p>
                  <div className="flex flex-wrap gap-1.5">
                    {linkedAssets.downstream.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => onSelectAtom(d.id)}
                        className="rounded-pill border border-line bg-studio-paper px-2.5 py-1 text-[11px] text-text-2 hover:border-warn hover:text-warn"
                      >
                        {d.id} {d.titleZh}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Linked mock written subparts */}
            {linkedAssets.subparts.length > 0 && (
              <div className="space-y-1.5 border-t border-line-hair pt-3">
                <p className="text-[11px] font-semibold text-studio-pine">关联模拟大题（点击直练）</p>
                {linkedAssets.subparts.map(({ problem, subpart }) => {
                  const rec = ledger[subpart.id];
                  return (
                    <button
                      key={subpart.id}
                      type="button"
                      onClick={() => onJumpToSubpart(problem.id, subpart.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-studio-paper px-3 py-2 text-left text-xs hover:border-studio-pine-border"
                    >
                      <span className="truncate font-medium text-text">
                        {problem.numberLabel} ({subpart.label}) · [{subpart.points}p]
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[11px]">
                        <span>{rec?.outcome === "retry" ? "!" : rec ? "○" : "·"}</span>
                        <ArrowRight className="h-3 w-3 text-studio-pine" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Linked high-score variants */}
            {linkedAssets.variants.length > 0 && (
              <div className="space-y-1.5 border-t border-line-hair pt-3">
                <p className="text-[11px] font-semibold text-text-2">关联高分同族变式</p>
                {linkedAssets.variants.map((v) => {
                  const rec = ledger[v.id];
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => onJumpToVariant(v.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-studio-paper px-3 py-2 text-left text-xs hover:border-studio-pine-border"
                    >
                      <span className="truncate text-text">{v.titleZh}</span>
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[11px]">
                        <span>{rec?.outcome === "retry" ? "!" : rec ? "○" : "·"}</span>
                        <ArrowRight className="h-3 w-3 text-text-3" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Linked theorems */}
            {linkedAssets.theorems.length > 0 && (
              <div className="space-y-1.5 border-t border-line-hair pt-3">
                <p className="text-[11px] font-semibold text-indigo">关联必背英文定理</p>
                {linkedAssets.theorems.map((th) => (
                  <button
                    key={th.id}
                    type="button"
                    onClick={() => onJumpToTheorem(th.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-indigo-soft px-3 py-2 text-left text-xs text-indigo hover:opacity-85"
                  >
                    <span className="flex items-center gap-1.5 truncate font-medium">
                      <ScrollText className="h-3.5 w-3.5 shrink-0" />
                      {th.nameEn}
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {/* Linked diagnostic MCQ status */}
            {linkedAssets.diagnostics.length > 0 && (
              <div className="space-y-1.5 border-t border-line-hair pt-3 text-xs">
                <p className="text-[11px] font-semibold text-text-3">对应模拟选择题状态</p>
                {linkedAssets.diagnostics.map((q) => {
                  const ans = diagnosticAnswers[q.id];
                  const stateText = !diagnosticSubmitted
                    ? ans
                      ? `已选 ${ans.toUpperCase()}`
                      : "未测"
                    : !ans ? "未测" : ans === q.correctOption
                      ? "首答正确"
                      : `✗ 错选（正解 ${q.correctOption.toUpperCase()}）`;
                  return (
                    <div
                      key={q.id}
                      className="flex items-center justify-between rounded-sm bg-studio-well px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="truncate text-text-2">{q.sourceLabel}</span>
                      <span className="shrink-0 font-mono font-medium text-text">{stateText}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
