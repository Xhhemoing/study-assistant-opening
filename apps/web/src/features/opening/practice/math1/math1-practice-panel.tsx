"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  SelfOptimizationDirectives,
} from "@aistudy/domain";
import { calculatedHere, practiceItems } from "../math1-exam-store";
import { getVerifiedSessionNamespace } from "../../../auth/session-identity";
import { FreeProof } from "./free-proof";
import type {
  Math1Draft,
  Math1CurriculumPayload,
  Math1LedgerRecord,
  Math1PracticeTarget,
  Math1Subpart,
} from "../math1-exam-types";
import { Math1TutorReply, type TutorReply } from "./math1-tutor-reply";
import { MathProse } from "./math1-formula-text";
import { MATH1_ATOM_LESSONS } from "./math1-lessons-data";
import type { StudyDepth } from "../v19/stage-types";
import { StudyDepthToggle } from "../v19/study-depth-toggle";

export type Math1PracticePanelProps = {
  curriculum: Math1CurriculumPayload;
  studyDepth?: StudyDepth;
  onChangeStudyDepth?: (next: StudyDepth) => void;
  activeProblemId: string;
  activeSubpartId?: string | null;
  activeVariantId?: string | null;
  draft?: Math1Draft;
  onDraft: (patch: Partial<Math1Draft>) => void;
  pendingOnly: boolean;
  pending: ReturnType<typeof practiceItems>;
  taught: boolean;
  resumeWriting: boolean;
  nextTarget?: Math1PracticeTarget;
  onPractice: (target: Math1PracticeTarget) => void;
  onSelectVariant: (variantId: string, pendingOnly?: boolean) => void;
  ledger: Readonly<Record<string, Math1LedgerRecord>>;
  directives: SelfOptimizationDirectives;
  pinTheoremDrawer: boolean;
  liveModelReady: boolean;
  onSelectProblem: (problemId: string, subpartId?: string, pendingOnly?: boolean) => void;
  onRecordResult: (record: Math1LedgerRecord, answer: string) => void;
  onTheoremPeek: () => void;
  onTogglePinTheorem: () => void;
  onDisableOptRule: (ruleId: string) => void;
  onJumpToAtom: (atomId: string) => void;
  onJumpToLearn: (atomId: string) => void;
};

type PracticeMode = "mock" | "variants" | "hollow_only";

export function Math1PracticePanel({
  curriculum,
  studyDepth = "standard",
  onChangeStudyDepth,
  activeProblemId,
  activeSubpartId: selectedSubId,
  activeVariantId: selectedVariantId,
  pendingOnly,
  pending,
  taught,
  resumeWriting,
  nextTarget,
  onPractice,
  draft,
  onDraft,
  onSelectVariant,
  ledger,
  directives,
  pinTheoremDrawer,
  liveModelReady,
  onSelectProblem,
  onRecordResult,
  onTheoremPeek,
  onTogglePinTheorem,
  onDisableOptRule,
  onJumpToAtom,
  onJumpToLearn,
}: Math1PracticePanelProps) {
  const mode: PracticeMode = pendingOnly ? "hollow_only" : selectedVariantId ? "variants" : "mock";
  const [theoremPeekOpen, setTheoremPeekOpen] = useState(false);

  const answer = draft?.answer ?? "";
  const reasoning = draft?.reasoning ?? "";
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [capNormal, setCapNormal] = useState<"up" | "down">();
  const checkedIds = draft?.checked ?? [];
  const [curLevel, setHintLevel] = useState(0);
  const [solutionOpen, setSolutionOpen] = useState(false);
  const [curResult, setResult] = useState<Math1VerifyResult>();
  const [failure, setFailure] = useState("");
  const [verifying, setVerifying] = useState(false);

  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorReply, setTutorReply] = useState<TutorReply | null>(null);
  const [tutorLoading, setTutorLoading] = useState(false);

  useEffect(() => {
    if (resumeWriting) answerRef.current?.focus();
    function captureSelection() {
      const selected = window.getSelection();
      if (selected && !selected.isCollapsed && promptRef.current?.contains(selected.anchorNode)
        && promptRef.current.contains(selected.focusNode)) {
        setSelection(selected.toString().trim().slice(0, 400));
      }
    }
    document.addEventListener("selectionchange", captureSelection);
    return () => document.removeEventListener("selectionchange", captureSelection);
  }, [resumeWriting]);

  const activeMock =
    curriculum.mockProblems.find((p) => p.id === activeProblemId) ??
    curriculum.mockProblems[0]!;
  const currentSub: Math1Subpart =
    activeMock.subparts.find((s) => s.id === selectedSubId) ?? activeMock.subparts[0]!;

  const items = practiceItems(curriculum);
  const allVariantItems = items.filter(item => "variantId" in item.target);
  const depthFilteredVariants = useMemo(() => {
    if (studyDepth === "standard") return allVariantItems;
    const targetDiff = studyDepth === "shallow" ? "core" : "challenge";
    const matched = allVariantItems.filter(item => {
      const v = curriculum.variantProblems.find(vp => vp.id === item.id);
      return v?.difficulty === targetDiff;
    });
    return matched.length > 0 ? matched : allVariantItems;
  }, [allVariantItems, curriculum.variantProblems, studyDepth]);
  const visible = pendingOnly ? pending : depthFilteredVariants;
  function selectItem(target: Math1PracticeTarget, filtered: boolean) {
    if ("variantId" in target) onSelectVariant(target.variantId, filtered);
    else onSelectProblem(target.problemId, target.subpartId, filtered);
  }

  const currentVariant = curriculum.variantProblems.find(v => v.id === selectedVariantId);

  const activeItem = currentVariant
    ? {
        ...currentVariant,
        atomId: currentVariant.linkedAtomId,
        label: `${currentVariant.titleZh} (${currentVariant.difficulty === "challenge" ? "冲刺拔高" : "高频变式"})`,
        trapNote: currentVariant.twistNote,
        proof: false,
        kind: "variant" as const,
      }
    : {
        ...currentSub,
        parentProblemId: activeMock.id,
        label: `${activeMock.numberLabel} (${currentSub.label}) · [${currentSub.points} p]`,
        proof: currentSub.verifierKind === "proof_check",
        kind: "subpart" as const,
      };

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

  const pinned = pinTheoremDrawer && !!linkedContext?.theorem;
  const usedHint = taught || !!draft?.assisted || pinned || curLevel > 0 || solutionOpen || theoremPeekOpen;
  useEffect(() => {
    if (pinned && !draft?.assisted) onDraft({ assisted: true });
  }, [pinned, draft?.assisted, onDraft]);

  function toggleJustify(id: string) {
    const checked = checkedIds.includes(id) ? checkedIds.filter(key => key !== id) : [...checkedIds, id];
    onDraft({ checked });
    setResult(undefined);
  }

  function editAnswer(next: string) {
    onDraft({ answer: next, checked: [], verifiedAt: undefined, assisted: usedHint || checklistOpen });
    setReviewing(false);
    setFailure("");
    setResult(undefined);
  }

  async function handleVerify() {
    if (!activeItem || verifying) return;
    if (reasoningPrompt && !reasoning.trim()) {
      setFailure(`${reasoningPrompt}，再验算结果。`);
      return;
    }
    const submittedAt = Date.now();
    setFailure("");
    setVerifying(true);
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_item",
          itemKind: activeItem.kind,
          itemId: activeItem.id,
          userInput: answer,
          checkedJustifyIds: checkedIds,
          usedHint,
        }),
      });
      const data = (await res.json()) as { result?: Math1VerifyResult };
      if (!res.ok || !data.result) throw new Error("verification unavailable");
      setResult(data.result);
      if (data.result.trapMatched) onDraft({ assisted: true });
      if (data.result.mathCorrect) setReviewing(true);
      if (data.result.ok) {
        onRecordResult({
          itemId: activeItem.id,
          atomId: activeItem.atomId,
          outcome: data.result.masteryOutcome,
          capability: data.result.capability,
          mathCorrect: data.result.mathCorrect,
          usedHint,
          justifyComplete: data.result.justifyComplete,
          lastError: data.result.masteryOutcome === "retry" ? data.result.feedbackZh : undefined,
          updatedAt: submittedAt,
        }, answer);
      }
    } catch {
      setFailure("验算暂时失败，草稿已保留，请重试。");
    } finally {
      setVerifying(false);
    }
  }

  async function handleAskTutor(question = tutorQuestion) {
    if (!activeItem || !question.trim() || tutorLoading) return;
    setFailure("");
    setTutorLoading(true);
    try {
      const res = await fetch("/api/opening/practice/math1-exam", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ask_tutor",
          itemKind: activeItem.kind,
          itemId: activeItem.id,
          question: question.trim(),
          userDraft: [answer, reasoning].filter(Boolean).join("\n").slice(0, 400),
        }),
      });
      const data = (await res.json()) as TutorReply;
      if (!res.ok || !data.reply) throw new Error("tutor unavailable");
      onDraft({ assisted: true });
      setTutorReply(data);
      if (question === tutorQuestion) setTutorQuestion("");
      setSelection("");
    } catch {
      setFailure("暂时无法获取讲解，请重试。");
    } finally {
      setTutorLoading(false);
    }
  }

  const curLedger = activeItem ? ledger[activeItem.id] : undefined;
  const reviewedAfterSuccess = usedHint && calculatedHere(curLedger) && draft?.verifiedAt === curLedger?.updatedAt;
  const reasoningPrompt = activeItem?.id === "V52" ? "先写底盖外法向和通量拆分式"
    : activeItem?.id === "V12" ? "先判断驻点类型，写出判别依据" : undefined;
  const checklistOpen = reviewing || checkedIds.length > 0 || (!!draft?.verifiedAt && !!curLedger?.mathCorrect);
  const nextId = nextTarget && ("variantId" in nextTarget ? nextTarget.variantId : nextTarget.subpartId);

  return (
    <div
      data-testid="math1-practice-panel"
      data-study-depth={studyDepth}
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-10"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-studio-panel px-4 py-3 shadow-studio-card">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["mock", "模拟大卷 · 90 分钟 · 10 分"],
              [
                "variants",
                studyDepth === "shallow"
                  ? `高分同族变式 · 基础 (${depthFilteredVariants.length} 题)`
                  : studyDepth === "deep"
                    ? `高分同族变式 · 拔高 (${depthFilteredVariants.length} 题)`
                    : `高分同族变式 (${curriculum.variantProblems.length} 题)`,
              ],
              ["hollow_only", `待复练 (${pending.length})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              disabled={k === "hollow_only" && !pending.length}
              onClick={() => {
                if (k === "mock") {
                  onSelectProblem(activeMock.id, currentSub.id);
                  return;
                }
                if (k === "hollow_only") return selectItem(pending[0]!.target, true);
                const next =
                  (currentVariant && depthFilteredVariants.some(d => d.id === currentVariant.id)
                    ? currentVariant
                    : undefined) ??
                  curriculum.variantProblems.find(v => v.id === depthFilteredVariants[0]?.id) ??
                  curriculum.variantProblems[0];
                if (next) onSelectVariant(next.id);
              }}
              aria-pressed={mode === k}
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
        <div className="flex flex-wrap items-center gap-2.5">
          {onChangeStudyDepth ? (
            <StudyDepthToggle
              depth={studyDepth}
              compact
              topicLabel={linkedContext?.atom?.titleZh}
              onChange={next => {
                onChangeStudyDepth(next);
                if (mode === "variants" && next !== "standard") {
                  const targetDiff = next === "shallow" ? "core" : "challenge";
                  const matching = curriculum.variantProblems.find(
                    v => v.difficulty === targetDiff && v.linkedAtomId === activeItem.atomId,
                  ) ?? curriculum.variantProblems.find(v => v.difficulty === targetDiff);
                  if (matching && matching.id !== selectedVariantId) {
                    onSelectVariant(matching.id);
                  }
                }
              }}
            />
          ) : null}
          <span className="text-xs text-text-3">
            {liveModelReady ? "可追问 AI 助教" : "可查看双语讲解"}
          </span>
        </div>
      </div>

      {activeItem && studyDepth === "shallow" && MATH1_ATOM_LESSONS[activeItem.atomId] ? (
        <div
          data-testid="math1-practice-shallow-cue"
          className="rounded-md border-l-2 border-studio-pine bg-studio-well px-4 py-2.5 text-xs leading-relaxed text-text-2"
        >
          <strong className="text-studio-pine">浅 · 破题直觉（不剧透答案）：</strong>
          <MathProse text={MATH1_ATOM_LESSONS[activeItem.atomId]!.hookIntuitionZh} />
        </div>
      ) : activeItem && studyDepth === "deep" && linkedContext?.theorem ? (
        <div
          data-testid="math1-practice-deep-cue"
          className="rounded-md border-l-2 border-vermilion bg-studio-well px-4 py-2.5 text-xs leading-relaxed text-text-2"
        >
          <strong className="text-vermilion">深 · 严谨得分门槛（{linkedContext.theorem.nameZh}）：</strong>
          <span>{linkedContext.theorem.examUsageZh}</span>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <aside className="order-last space-y-2 rounded-card border border-line bg-studio-panel p-3.5 shadow-studio-card lg:order-first">
          {mode === "mock"
            ? curriculum.mockProblems.map((p) => {
                const practiced = p.subparts.filter(s => ledger[s.id]).length;
                const selected = p.id === activeMock.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProblem(p.id, p.subparts[0]?.id)}
                    className={`flex w-full flex-col gap-0.5 rounded-md border p-3 text-left ${
                      selected
                        ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                        : "border-transparent bg-studio-paper text-text hover:border-line"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{p.numberLabel}</span>
                      <span className="font-mono text-[11px] tabular-nums">
                        已练 {practiced}/{p.subparts.length}
                      </span>
                    </div>
                    <span className="text-xs text-text-2">{p.titleZh}</span>
                  </button>
                );
              })
            : visible.map((v) => {
                const rec = ledger[v.id];
                const selected = activeItem?.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => selectItem(v.target, pendingOnly)}
                    className={`flex w-full flex-col gap-0.5 rounded-md border p-3 text-left ${
                      selected
                        ? "border-studio-pine-border bg-studio-pine-soft text-studio-pine"
                        : "border-transparent bg-studio-paper text-text hover:border-line"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="truncate">{"problemId" in v.target && v.id + " · "}{v.title}</span>
                      <span className="font-mono text-[11px]">
                        {calculatedHere(rec) ? "✓" : rec?.outcome === "retry" ? "!" : rec ? "○" : "·"}
                      </span>
                    </div>
                  </button>
                );
              })}
        </aside>

        {activeItem && (
          <section className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-studio-panel p-5 shadow-studio-card sm:p-6">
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
                        if (!theoremPeekOpen && !pinTheoremDrawer) {
                          onTheoremPeek();
                          onDraft({ assisted: true });
                        }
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
                      calculatedHere(curLedger)
                        ? "bg-verified-soft text-verified"
                        : "bg-warn-soft text-warn"
                    }`}
                  >
                    {calculatedHere(curLedger) ? "上次独立算对" : curLedger.outcome === "retry" ? "再试一次"
                      : activeItem.proof ? "理由已自检" : curLedger.usedHint ? "受助练习" : "理由待自检"}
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

            {!currentVariant && (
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
                        onClick={() => onSelectProblem(activeMock.id, sub.id)}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-medium tabular-nums ${
                          active
                            ? "border-studio-pine bg-studio-pine text-studio-on-pine"
                            : "border-line bg-studio-paper text-text-2"
                        }`}
                      >
                        <span>({sub.label}) [{sub.points}p]</span>
                        <span>
                          {calculatedHere(rec) ? "✓" : rec?.outcome === "retry" ? "!" : rec ? "○" : "·"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div ref={promptRef} className="space-y-2">
              <span className="font-mono text-xs font-semibold text-indigo">{activeItem.label}</span>
              <p className="text-[15px] leading-relaxed text-text">
                <MathProse text={activeItem.promptEn} />
              </p>
              <p className="text-xs text-text-3">
                <MathProse text={activeItem.promptZh} />
              </p>
            </div>
            {selection && (
              <button className="self-start rounded-md bg-studio-pine-soft px-3 py-2 text-left text-xs text-studio-pine"
                type="button" disabled={tutorLoading}
                onClick={() => void handleAskTutor(`请结合本题解释「${selection}」，只提示下一步。`)}>
                追问选中部分 · {selection.slice(0, 36)}
              </button>
            )}
            {usedHint && <p className="text-xs text-warn">{reviewedAfterSuccess
              ? "原答案已独立算对，修改答案后记为受助练习。" : "这次已用讲解，提交后记为受助练习。"}</p>}

            <div className="grid gap-4 md:grid-cols-2">
              <div
                className={`space-y-3 rounded-md border border-line bg-studio-paper p-4 ${
                  directives.justifyFirstOrder ? "md:order-2" : ""
                }`}
              >
                {!activeItem.proof && (
                  <label className="block space-y-1 text-xs font-semibold text-text">
                    {reasoningPrompt ?? "推导草稿 · 供自己核对"}
                    <textarea rows={2} maxLength={400} value={reasoning} disabled={verifying}
                      onChange={e => {
                        setFailure("");
                        onDraft({ reasoning: e.target.value });
                      }}
                      className="w-full rounded-md border border-line bg-studio-panel px-3 py-2 font-mono text-sm font-normal" />
                  </label>
                )}
                {activeItem.proof && getVerifiedSessionNamespace() ? (
                  <FreeProof key={activeItem.id} inputRef={answerRef} itemId={activeItem.id} en={false}
                    value={answer} onChange={editAnswer} onAssist={() => onDraft({ assisted: true })} />
                ) : <>
                <label htmlFor="math1-answer-input" className="block text-xs font-semibold text-text">
                  {activeItem.proof ? "写出设式与论证，再对照范解自检" : "计算结果 · 支持分数、sqrt、pi、向量和方程"}
                </label>
                <textarea
                  ref={answerRef}
                  id="math1-answer-input"
                  rows={activeItem.proof ? 5 : 2}
                  maxLength={400}
                  disabled={verifying}
                  value={answer}
                  onChange={e => editAnswer(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && !activeItem.proof) {
                      e.preventDefault();
                      void handleVerify();
                    }
                  }}
                  placeholder={activeItem.inputPlaceholder}
                  className="w-full rounded-md border border-line bg-studio-panel px-3 py-2 font-mono text-sm text-text focus:border-studio-pine focus:outline-none"
                />
                </>}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeItem.proof && !checklistOpen) setReviewing(true);
                      else void handleVerify();
                    }}
                    disabled={verifying || !answer.trim()}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-studio-pine px-4 py-1.5 text-xs font-semibold text-studio-on-pine hover:opacity-90 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {verifying ? "核对中…" : activeItem.proof ? (checklistOpen ? "记录自检" : "对照步骤")
                      : checklistOpen ? "验算结果并记录自检" : "验算结果"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDraft({ assisted: true });
                      setHintLevel(level => Math.min(3, level + 1));
                    }}
                    className="inline-flex min-h-10 items-center gap-1 rounded-md border border-line bg-studio-panel px-3 py-1.5 text-xs font-medium text-text-2 hover:text-text"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    不剧透提示 L{Math.min(3, curLevel + 1)}/3
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDraft({ assisted: true });
                      if (solutionOpen) answerRef.current?.focus();
                      setSolutionOpen(!solutionOpen);
                    }}
                    className="inline-flex min-h-10 items-center gap-1 rounded-md border border-line bg-studio-panel px-3 py-1.5 text-xs font-medium text-text-2 hover:text-text"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {solutionOpen ? "收起标准解" : "核对满分写法"}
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
                      ? "别漏掉理由 · 作答后逐项核对"
                      : "考场步骤自检"}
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
                {!answer.trim() || !checklistOpen ? (
                  <p className="text-xs text-text-3">{activeItem.proof ? "写下论证，点「对照步骤」自检。" : "验算正确后逐项核对理由。"}</p>
                ) : (
                <div className="space-y-1.5">
                  {activeItem.justifyChecklist.map((j) => {
                    const checked = checkedIds.includes(j.id);
                    return (
                      <label
                        key={j.id}
                        className="flex cursor-pointer items-start gap-2 rounded-sm px-1.5 py-1 text-xs hover:bg-studio-well"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={verifying}
                          onChange={() => toggleJustify(j.id)}
                          className="mt-0.5 h-3.5 w-3.5 accent-studio-pine"
                        />
                        <span className="text-text-2">
                          <MathProse text={j.textEn} />
                        </span>
                      </label>
                    );
                  })}
                </div>)}
              </div>
            </div>
            {failure && <p role="alert" className="text-xs text-vermilion">{failure}</p>}
            {curResult && (
              <div
                data-testid="math1-verify-feedback"
                className={`rounded-md border-l-2 px-4 py-3 text-xs leading-relaxed ${
                  curResult.mathCorrect && !curLedger?.usedHint && curResult.justifyComplete
                    ? "border-verified bg-verified-soft text-verified"
                    : curResult.masteryOutcome === "hollow"
                      ? "border-warn bg-warn-soft text-warn"
                      : "border-vermilion bg-vermilion-soft text-vermilion"
                }`}
              >
                <div className="flex items-start gap-2 font-medium">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{reviewedAfterSuccess ? "原答案已独立算对，已保留首次记录。" : curResult.feedbackZh}</span>
                </div>
                {activeItem.id === "V52" && curResult.justifyComplete && curResult.mathCorrect && (
                  <div className="mt-3 space-y-2 border-t border-line pt-3 text-text">
                    <p>换个方向试试 · For the lower half-ball, which way does the outward normal on the disk at z = 0 point?</p>
                    {(["up", "down"] as const).map(direction => (
                      <button key={direction} type="button" aria-pressed={capNormal === direction}
                        className="mr-2 min-h-10 rounded-sm border border-line px-3 aria-pressed:bg-studio-pine-soft"
                        onClick={() => setCapNormal(direction)}>{direction === "up" ? "向上" : "向下"}</button>
                    ))}
                    {capNormal && <p role="status">{capNormal === "up" ? "答对了。" : "再看半球体的位置。"}下半球体在圆盘下方，所以圆盘的外法向指向 +z。</p>}
                  </div>
                )}
                {curResult.justifyComplete && curResult.masteryOutcome === "hollow" && nextTarget && nextId !== activeItem.id && (
                  <button type="button" className="mt-2 rounded-sm bg-studio-pine px-3 py-2 text-studio-on-pine"
                    onClick={() => onPractice(nextTarget)}>接着练 {nextId} →</button>
                )}
              </div>
            )}

            {curLevel > 0 && (
              <div className="space-y-2 rounded-md border-l-2 border-dashed border-line-strong bg-studio-well px-4 py-3 text-xs text-text-2">
                <p className="font-semibold text-text">分步提示 · 本题记为受助练习</p>
                {curLevel >= 1 && <p><strong>L1 破题：</strong><MathProse text={activeItem.l1Hint} /></p>}
                {curLevel >= 2 && <p><strong>L2 定理/公式：</strong><MathProse text={activeItem.l2Hint} /></p>}
                {curLevel >= 3 && <p><strong>L3 推导骨架：</strong><MathProse text={activeItem.l3Hint} /></p>}
              </div>
            )}

            {solutionOpen && (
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
                <span className="font-medium text-text-2">相关变式</span>
                {linkedContext.siblingVariants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onSelectVariant(v.id)}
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
                  maxLength={600}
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
                  <Math1TutorReply data={tutorReply} />
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
