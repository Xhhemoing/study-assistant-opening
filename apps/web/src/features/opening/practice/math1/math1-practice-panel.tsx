"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Compass,
  Eye,
  HelpCircle,
  ScrollText,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type {
  Math1VerifyResult,
  SelfOptAttemptEvent,
  SelfOptimizationDirectives,
} from "@aistudy/domain";
import type {
  Math1CurriculumPayload,
  Math1LedgerRecord,
  Math1Subpart,
  Math1VariantProblem,
} from "../math1-exam-types";
import { MathProse } from "./math1-formula-text";

export type Math1PracticePanelProps = {
  curriculum: Math1CurriculumPayload;
  activeProblemId: string;
  activeSubpartId?: string | null;
  activeVariantId?: string | null;
  initialMode?: "mock" | "variants" | "hollow_only";
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  directives: SelfOptimizationDirectives;
  pinTheoremDrawer: boolean;
  liveModelReady: boolean;
  onSelectProblem: (problemId: string, subpartId?: string) => void;
  onRecordResult: (record: Math1LedgerRecord, event: SelfOptAttemptEvent) => void;
  onRecordAttemptEvent: (event: SelfOptAttemptEvent) => void;
  onTheoremPeek: () => void;
  onTogglePinTheorem: () => void;
  onDisableOptRule: (ruleId: string) => void;
  onJumpToAtom: (atomId: string) => void;
  onJumpToLearn: (atomId: string) => void;
};

type PracticeMode = "mock" | "variants" | "hollow_only";

export function Math1PracticePanel({
  curriculum,
  activeProblemId,
  activeSubpartId,
  activeVariantId: propVariantId,
  initialMode = "mock",
  ledger,
  directives,
  pinTheoremDrawer,
  liveModelReady,
  onSelectProblem,
  onRecordResult,
  onRecordAttemptEvent,
  onTheoremPeek,
  onTogglePinTheorem,
  onDisableOptRule,
  onJumpToAtom,
  onJumpToLearn,
}: Math1PracticePanelProps) {
  const [mode, setMode] = useState<PracticeMode>(initialMode);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(activeSubpartId ?? null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    propVariantId ?? curriculum.variantProblems[0]?.id ?? "",
  );
  const [theoremPeekOpen, setTheoremPeekOpen] = useState(false);

  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [checkedJustify, setCheckedJustify] = useState<Record<string, string[]>>({});
  const [hintLevel, setHintLevel] = useState<Record<string, number>>({});
  const [solutionOpen, setSolutionOpen] = useState<Record<string, boolean>>({});
  const [verifyResults, setVerifyResults] = useState<Record<string, Math1VerifyResult>>({});
  const [verifying, setVerifying] = useState(false);

  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorReply, setTutorReply] = useState<{ text: string; source: string } | null>(null);
  const [tutorLoading, setTutorLoading] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (activeSubpartId) setSelectedSubId(activeSubpartId);
  }, [activeSubpartId]);

  useEffect(() => {
    if (propVariantId) setSelectedVariantId(propVariantId);
  }, [propVariantId]);

  const activeMock =
    curriculum.mockProblems.find((p) => p.id === activeProblemId) ??
    curriculum.mockProblems[0]!;
  const currentSub: Math1Subpart =
    activeMock.subparts.find((s) => s.id === selectedSubId) ?? activeMock.subparts[0]!;

  const hollowVariants = curriculum.variantProblems.filter((v) => {
    const rec = ledger[v.id];
    const parentHasHollow = Object.values(ledger).some(
      (r) => r.atomId === v.linkedAtomId && r.outcome === "hollow",
    );
    return !rec || rec.outcome !== "solid" || parentHasHollow;
  });

  const visibleVariants: readonly Math1VariantProblem[] =
    mode === "hollow_only" ? hollowVariants : curriculum.variantProblems;

  const currentVariant =
    visibleVariants.find((v) => v.id === selectedVariantId) ?? visibleVariants[0];

  const activeItem =
    mode === "mock"
      ? {
          id: currentSub.id,
          atomId: currentSub.atomId,
          parentProblemId: activeMock.id,
          label: `${activeMock.numberLabel} (${currentSub.label}) · [${currentSub.points} p]`,
          promptEn: currentSub.promptEn,
          promptZh: currentSub.promptZh,
          justifyChecklist: currentSub.justifyChecklist,
          l1Hint: currentSub.l1Hint,
          l2Hint: currentSub.l2Hint,
          l3Hint: currentSub.l3Hint,
          fullSolutionEn: currentSub.fullSolutionEn,
          fullSolutionZh: currentSub.fullSolutionZh,
          inputPlaceholder: currentSub.inputPlaceholder,
          trapNote: currentSub.trapNote,
          kind: "subpart" as const,
        }
      : currentVariant
        ? {
            id: currentVariant.id,
            atomId: currentVariant.linkedAtomId,
            parentProblemId: currentVariant.parentProblemId,
            label: `${currentVariant.titleZh} (${currentVariant.difficulty === "challenge" ? "冲刺拔高" : "高频变式"})`,
            promptEn: currentVariant.promptEn,
            promptZh: currentVariant.promptZh,
            justifyChecklist: currentVariant.justifyChecklist,
            l1Hint: currentVariant.l1Hint,
            l2Hint: currentVariant.l2Hint,
            l3Hint: currentVariant.l3Hint,
            fullSolutionEn: currentVariant.fullSolutionEn,
            fullSolutionZh: currentVariant.fullSolutionZh,
            inputPlaceholder: currentVariant.inputPlaceholder,
            trapNote: currentVariant.twistNote,
            kind: "variant" as const,
          }
        : null;

  // Cross-linked atom, theorem, and sibling variants for the current question
  const linkedContext = useMemo(() => {
    if (!activeItem) return null;
    const atom = curriculum.atoms.find((a) => a.id === activeItem.atomId);
    const theorem = curriculum.theoremVault.find((th) => th.atomId === activeItem.atomId);
    const siblingVariants = curriculum.variantProblems.filter(
      (v) => v.parentProblemId === activeItem.parentProblemId && v.id !== activeItem.id,
    );
    return { atom, theorem, siblingVariants };
  }, [curriculum, activeItem]);

  function toggleJustify(itemId: string, jId: string) {
    setCheckedJustify((prev) => {
      const cur = prev[itemId] ?? [];
      const next = cur.includes(jId) ? cur.filter((x) => x !== jId) : [...cur, jId];
      return { ...prev, [itemId]: next };
    });
  }

  async function handleVerify() {
    if (!activeItem) return;
    setVerifying(true);
    try {
      const usedHint = (hintLevel[activeItem.id] ?? 0) > 0 || Boolean(solutionOpen[activeItem.id]);
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_item",
          itemKind: activeItem.kind,
          itemId: activeItem.id,
          userInput: inputs[activeItem.id] ?? "",
          checkedJustifyIds: checkedJustify[activeItem.id] ?? [],
          usedHint,
        }),
      });
      const data = (await res.json()) as { result?: Math1VerifyResult };
      if (data.result) {
        setVerifyResults((prev) => ({ ...prev, [activeItem.id]: data.result! }));
        const attemptEvent: SelfOptAttemptEvent = {
          itemId: activeItem.id,
          atomId: activeItem.atomId,
          mathCorrect: data.result.mathCorrect,
          justifyComplete: data.result.justifyComplete,
          usedHint,
          masteryOutcome: data.result.masteryOutcome,
          timestamp: Date.now(),
        };
        if (data.result.mathCorrect) {
          onRecordResult(
            {
              itemId: activeItem.id,
              atomId: activeItem.atomId,
              outcome: data.result.masteryOutcome,
              usedHint,
              justifyComplete: data.result.justifyComplete,
              updatedAt: attemptEvent.timestamp,
            },
            attemptEvent,
          );
        } else {
          onRecordAttemptEvent(attemptEvent);
        }
      }
    } finally {
      setVerifying(false);
    }
  }

  async function handleAskTutor() {
    if (!activeItem || !tutorQuestion.trim()) return;
    setTutorLoading(true);
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ask_tutor",
          itemKind: activeItem.kind,
          itemId: activeItem.id,
          question: tutorQuestion.trim(),
          userDraft: inputs[activeItem.id] ?? "",
        }),
      });
      const data = (await res.json()) as { reply?: string; source?: string };
      if (data.reply) {
        setTutorReply({ text: data.reply, source: data.source ?? "deterministic" });
      }
      setTutorQuestion("");
    } finally {
      setTutorLoading(false);
    }
  }

  const curLevel = activeItem ? (hintLevel[activeItem.id] ?? 0) : 0;
  const curResult = activeItem ? verifyResults[activeItem.id] : undefined;
  const curLedger = activeItem ? ledger[activeItem.id] : undefined;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-studio-panel px-4 py-3 shadow-studio-card">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["mock", "模拟大卷 (Problems 1–5 · 10分)"],
              ["variants", `高分同族变式 (${curriculum.variantProblems.length} 题)`],
              ["hollow_only", `专杀 ○ / 未稳狙击 (${hollowVariants.length})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={`min-h-9 rounded-pill px-3.5 py-1 text-xs font-medium ${
                mode === k
                  ? "bg-studio-pine text-studio-on-pine"
                  : "bg-studio-paper text-text-2 hover:text-text"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-text-3">
          {liveModelReady ? "确定性符号验算 + 真大模型助教已连通" : "确定性符号验算 + 双语引导就绪"}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <aside className="space-y-2 rounded-card border border-line bg-studio-panel p-3.5 shadow-studio-card">
          {mode === "mock"
            ? curriculum.mockProblems.map((p) => {
                const solidSubs = p.subparts.filter((s) => ledger[s.id]?.outcome === "solid").length;
                const selected = p.id === activeMock.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectProblem(p.id, p.subparts[0]?.id);
                      setSelectedSubId(p.subparts[0]?.id ?? null);
                      setTutorReply(null);
                      setTheoremPeekOpen(false);
                    }}
                    className={`flex w-full flex-col gap-0.5 rounded-md border p-3 text-left ${
                      selected
                        ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                        : "border-transparent bg-studio-paper text-text hover:border-line"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{p.numberLabel}</span>
                      <span className="font-mono text-[11px] tabular-nums">
                        ● {solidSubs}/{p.subparts.length}
                      </span>
                    </div>
                    <span className="text-xs text-text-2">{p.titleZh}</span>
                  </button>
                );
              })
            : visibleVariants.map((v) => {
                const rec = ledger[v.id];
                const selected = currentVariant?.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setSelectedVariantId(v.id);
                      setTutorReply(null);
                      setTheoremPeekOpen(false);
                    }}
                    className={`flex w-full flex-col gap-0.5 rounded-md border p-3 text-left ${
                      selected
                        ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                        : "border-transparent bg-studio-paper text-text hover:border-line"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="truncate">{v.titleZh}</span>
                      <span className="font-mono text-[11px]">
                        {rec?.outcome === "solid" ? "●" : rec?.outcome === "hollow" ? "○" : "·"}
                      </span>
                    </div>
                    <span className="text-[11px] text-text-3">{v.twistNote}</span>
                  </button>
                );
              })}
        </aside>

        {activeItem && (
          <section className="flex flex-col gap-4 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-6">
            {/* Cross-link context strip: Atom + In-Place Theorem Peek (never loses draft) */}
            {linkedContext && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-hair bg-studio-well px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {linkedContext.atom && (
                    <>
                      <button
                        type="button"
                        onClick={() => onJumpToLearn(linkedContext.atom!.id)}
                        className="inline-flex items-center gap-1 rounded-pill bg-studio-pine px-2.5 py-0.5 font-semibold text-studio-on-pine hover:opacity-90"
                      >
                        <BookOpen className="h-3 w-3" />
                        不会这题？先学 {linkedContext.atom.id} {linkedContext.atom.titleZh}
                      </button>
                      <button
                        type="button"
                        onClick={() => onJumpToAtom(linkedContext.atom!.id)}
                        className="inline-flex items-center gap-1 rounded-pill border border-line bg-studio-panel px-2.5 py-0.5 font-medium text-text-2 hover:border-studio-pine-border hover:text-studio-pine"
                      >
                        <Compass className="h-3 w-3" />
                        看星图
                      </button>
                    </>
                  )}
                  {linkedContext.theorem && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!theoremPeekOpen && !pinTheoremDrawer) onTheoremPeek();
                        setTheoremPeekOpen((v) => !v);
                      }}
                      className="inline-flex items-center gap-1 rounded-pill border border-indigo bg-indigo-soft px-2.5 py-0.5 font-medium text-indigo hover:opacity-85"
                    >
                      <ScrollText className="h-3 w-3" />
                      {theoremPeekOpen || pinTheoremDrawer
                        ? "定理速查已展开"
                        : `原位速查：${linkedContext.theorem.nameEn}`}
                    </button>
                  )}
                </div>
                {curLedger && (
                  <span
                    className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                      curLedger.outcome === "solid"
                        ? "bg-verified-soft text-verified"
                        : "bg-warn-soft text-warn"
                    }`}
                  >
                    {curLedger.outcome === "solid" ? "● 独立满分" : "○ 受助/待补前提"}
                  </span>
                )}
              </div>
            )}

            {(theoremPeekOpen || pinTheoremDrawer) && linkedContext?.theorem && (
              <div className="rounded-md border-l-2 border-indigo bg-indigo-soft px-4 py-3 text-xs leading-relaxed text-text">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-indigo">
                    {linkedContext.theorem.nameEn}（不跳页速查 · 草稿保留）
                  </p>
                  <button
                    type="button"
                    onClick={onTogglePinTheorem}
                    className="text-[11px] font-medium text-indigo underline underline-offset-2"
                  >
                    {pinTheoremDrawer ? "取消常驻" : "设为常驻"}
                  </button>
                </div>
                <p className="mt-1">
                  <MathProse text={linkedContext.theorem.statementEn} />
                </p>
                <p className="mt-1.5 text-[11px] text-text-2">
                  口诀：{linkedContext.theorem.memoryHookZh}
                </p>
              </div>
            )}

            {/* Self-Optimization Transparent Micro-Banners (zero muscle-memory break) */}
            {directives.prereqRescue && directives.prereqRescue.failedAtomId === activeItem.atomId && (
              <div
                data-testid="self-opt-prereq-rescue"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border-l-2 border-vermilion bg-vermilion-soft px-3.5 py-2.5 text-xs text-vermilion"
              >
                <span>
                  <strong>自优化 · 拓扑急救：</strong>
                  {directives.prereqRescue.reasonZh}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {directives.prereqRescue.rescueAtomIds.map((rid) => {
                    const ra = curriculum.atoms.find((a) => a.id === rid);
                    return (
                      <button
                        key={rid}
                        type="button"
                        onClick={() => onJumpToLearn(rid)}
                        className="rounded-pill bg-studio-panel px-2.5 py-0.5 font-semibold text-vermilion hover:opacity-85"
                      >
                        先学前置 {rid} {ra?.titleZh ?? ""} →
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => onDisableOptRule("prereq_rescue")}
                    className="text-[11px] underline opacity-75"
                  >
                    忽略
                  </button>
                </div>
              </div>
            )}

            {directives.scaffoldWithdrawn && (
              <div
                data-testid="self-opt-scaffold-withdrawn"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border-l-2 border-verified bg-verified-soft px-3.5 py-2 text-xs text-verified"
              >
                <span>
                  <strong>自优化 · 熟手撤梯：</strong>
                  {directives.scaffoldReasonZh}
                </span>
                <button
                  type="button"
                  onClick={() => onDisableOptRule("scaffold_withdraw")}
                  className="text-[11px] underline opacity-75"
                >
                  恢复常规提示
                </button>
              </div>
            )}

            {directives.suggestPinTheoremDrawer && !pinTheoremDrawer && linkedContext?.theorem && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-studio-well px-3.5 py-2 text-xs text-text-2">
                <span>自优化建议：你本轮高频查定理原文，要将「定理速查条」默认常驻展开吗？</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onTogglePinTheorem}
                    className="rounded-sm bg-indigo px-2.5 py-0.5 text-[11px] font-medium text-on-ink"
                  >
                    一键常驻
                  </button>
                  <button
                    type="button"
                    onClick={() => onDisableOptRule("pin_theorem")}
                    className="text-[11px] text-text-3 underline"
                  >
                    不用
                  </button>
                </div>
              </div>
            )}

            {mode === "mock" && (
              <div className="space-y-2 border-b border-line pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-serif text-lg font-semibold text-text">
                    {activeMock.numberLabel} · {activeMock.titleZh}
                  </h2>
                  <span className="rounded-pill bg-studio-well px-2.5 py-0.5 font-mono text-xs tabular-nums text-text-2">
                    共 {activeMock.totalPoints} 分
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-text">
                  <MathProse text={activeMock.stemEn} />
                </p>
                <p className="text-xs text-text-3">
                  <MathProse text={activeMock.stemZh} />
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  {activeMock.subparts.map((sub) => {
                    const rec = ledger[sub.id];
                    const active = sub.id === currentSub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => {
                          setSelectedSubId(sub.id);
                          setTutorReply(null);
                          setTheoremPeekOpen(false);
                        }}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-medium tabular-nums ${
                          active
                            ? "border-studio-pine bg-studio-pine text-studio-on-pine"
                            : "border-line bg-studio-paper text-text-2"
                        }`}
                      >
                        <span>({sub.label}) [{sub.points}p]</span>
                        <span>
                          {rec?.outcome === "solid" ? "●" : rec?.outcome === "hollow" ? "○" : "·"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <span className="font-mono text-xs font-semibold text-indigo">{activeItem.label}</span>
              <p className="text-[15px] leading-relaxed text-text">
                <MathProse text={activeItem.promptEn} />
              </p>
              <p className="text-xs text-text-3">
                <MathProse text={activeItem.promptZh} />
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div
                className={`space-y-3 rounded-md border border-line bg-studio-paper p-4 ${
                  directives.justifyFirstOrder ? "md:order-2" : ""
                }`}
              >
                <label htmlFor="math1-answer-input" className="block text-xs font-semibold text-text">
                  你的计算结果 / 表达式（支持分数、sqrt、pi、向量、方程）
                </label>
                <input
                  id="math1-answer-input"
                  type="text"
                  value={inputs[activeItem.id] ?? ""}
                  onChange={(e) =>
                    setInputs((prev) => ({ ...prev, [activeItem.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) void handleVerify();
                  }}
                  placeholder={activeItem.inputPlaceholder}
                  className="w-full rounded-md border border-line bg-studio-panel px-3 py-2 font-mono text-sm text-text focus:border-studio-pine focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleVerify()}
                    disabled={verifying}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-studio-pine px-4 py-1.5 text-xs font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {verifying ? "验算中..." : "确定性符号验算"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setHintLevel((prev) => ({
                        ...prev,
                        [activeItem.id]: Math.min(3, (prev[activeItem.id] ?? 0) + 1),
                      }))
                    }
                    className="inline-flex min-h-10 items-center gap-1 rounded-md border border-line bg-studio-panel px-3 py-1.5 text-xs font-medium text-text-2 hover:text-text"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    不剧透提示 L{Math.min(3, curLevel + 1)}/3
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSolutionOpen((prev) => ({
                        ...prev,
                        [activeItem.id]: !prev[activeItem.id],
                      }))
                    }
                    className="inline-flex min-h-10 items-center gap-1 rounded-md border border-line bg-studio-panel px-3 py-1.5 text-xs font-medium text-text-2 hover:text-text"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {solutionOpen[activeItem.id] ? "收起标准解" : "核对满分写法"}
                  </button>
                </div>
              </div>

              <div
                data-testid="math1-justify-panel"
                data-justify-first={directives.justifyFirstOrder ? "true" : "false"}
                className={`space-y-2 rounded-md border p-4 ${
                  directives.justifyFirstOrder
                    ? "border-vermilion bg-vermilion-wash md:order-1"
                    : "border-line bg-studio-paper"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-indigo">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {directives.justifyFirstOrder
                      ? "自优化前置：先验考场 Justify 前提，再动笔算！"
                      : "考场 Justify 必写前提自检（防漏步骤扣分）"}
                  </p>
                  {directives.justifyFirstOrder && (
                    <button
                      type="button"
                      onClick={() => onDisableOptRule("justify_first")}
                      className="text-[11px] text-vermilion underline"
                    >
                      还原顺序
                    </button>
                  )}
                </div>
                {directives.justifyFirstOrder && directives.justifyFirstReasonZh && (
                  <p className="text-[11px] text-vermilion">{directives.justifyFirstReasonZh}</p>
                )}
                <div className="space-y-1.5">
                  {activeItem.justifyChecklist.map((j) => {
                    const checked = (checkedJustify[activeItem.id] ?? []).includes(j.id);
                    return (
                      <label
                        key={j.id}
                        className="flex cursor-pointer items-start gap-2 rounded-sm px-1.5 py-1 text-xs hover:bg-studio-well"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleJustify(activeItem.id, j.id)}
                          className="mt-0.5 h-3.5 w-3.5 accent-studio-pine"
                        />
                        <span className="text-text-2">
                          <MathProse text={j.textEn} />
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {curResult && (
              <div
                data-testid="math1-verify-feedback"
                className={`rounded-md border-l-2 px-4 py-3 text-xs leading-relaxed ${
                  curResult.masteryOutcome === "solid"
                    ? "border-verified bg-verified-soft text-verified"
                    : curResult.masteryOutcome === "hollow"
                      ? "border-warn bg-warn-soft text-warn"
                      : "border-vermilion bg-vermilion-soft text-vermilion"
                }`}
              >
                <div className="flex items-start gap-2 font-medium">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{curResult.feedbackZh}</span>
                </div>
              </div>
            )}

            {curLevel > 0 && (
              <div className="space-y-2 rounded-md border-l-2 border-dashed border-line-strong bg-studio-well px-4 py-3 text-xs text-text-2">
                <p className="font-semibold text-text">受助分步提示（灰墨 · 本轮记 ○，绝不直接剧透）</p>
                {curLevel >= 1 && <p><strong>L1 破题：</strong><MathProse text={activeItem.l1Hint} /></p>}
                {curLevel >= 2 && <p><strong>L2 定理/公式：</strong><MathProse text={activeItem.l2Hint} /></p>}
                {curLevel >= 3 && <p><strong>L3 推导骨架：</strong><MathProse text={activeItem.l3Hint} /></p>}
              </div>
            )}

            {solutionOpen[activeItem.id] && (
              <div className="space-y-2.5 rounded-md border border-line bg-studio-well p-4 text-xs leading-relaxed">
                <p className="font-semibold text-studio-pine">标准英文考场满分写法（Exam-Ready Solution）</p>
                <div className="whitespace-pre-wrap break-words text-[13px] text-text">
                  <MathProse text={activeItem.fullSolutionEn} />
                </div>
                <p className="border-t border-line pt-2 font-semibold text-text">中文深度拆解与避坑</p>
                <div className="whitespace-pre-wrap text-text-2">
                  <MathProse text={activeItem.fullSolutionZh} />
                </div>
                <p className="text-vermilion">易错警示：<MathProse text={activeItem.trapNote} /></p>
              </div>
            )}

            {/* Sibling variant sniper strip */}
            {linkedContext && linkedContext.siblingVariants.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-line-hair bg-studio-paper px-3.5 py-2.5 text-xs">
                <span className="font-medium text-text-2">趁热同族变式狙击（无提示冲 ●）：</span>
                {linkedContext.siblingVariants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setMode("variants");
                      setSelectedVariantId(v.id);
                      setTutorReply(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-pill border border-studio-pine-border bg-studio-pine-soft px-2.5 py-0.5 text-[11px] font-medium text-studio-pine hover:opacity-85"
                  >
                    {v.titleZh}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                ))}
              </div>
            )}

            <div className="rounded-md border border-line bg-studio-paper p-3.5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-studio-pine" />
                <input
                  type="text"
                  value={tutorQuestion}
                  onChange={(e) => setTutorQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) void handleAskTutor();
                  }}
                  placeholder="卡在哪一步了？直接问助教（如：为什么这题边界可以忽略 / 怎么判定向相容？）"
                  className="min-w-0 flex-1 bg-transparent text-xs text-text placeholder:text-text-3 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAskTutor()}
                  disabled={tutorLoading || !tutorQuestion.trim()}
                  className="inline-flex min-h-8 items-center gap-1 rounded-sm bg-ink px-3 py-1 text-xs font-medium text-on-ink disabled:opacity-40"
                >
                  <Send className="h-3 w-3" />
                  {tutorLoading ? "思考中" : "追问"}
                </button>
              </div>
              {tutorReply && (
                <div className="mt-2.5 border-t border-line-hair pt-2.5 text-xs leading-relaxed text-text-2">
                  <div className="whitespace-pre-wrap">
                    <MathProse text={tutorReply.text} />
                  </div>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
