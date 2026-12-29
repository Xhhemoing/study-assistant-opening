"use client";

import { useEffect, useRef, useState } from "react";
import { MathFormulaBlock } from "../math1/math1-formula-text";
import { Check, ChevronDown, HelpCircle, RefreshCw } from "lucide-react";
import {
  DraftVermilionStage,
  HintLadderV5,
  InlineTranscriptionStrip,
  IpadInkCanvas,
  MasteryDot,
  PrimaryActionButton,
  PrimaryActionLayer,
  StepFallbackList,
  StepListEditor,
  TraceTable408,
  TraceTable408Tcp,
  VerificationBadge,
  type StepListPresetKind,
} from "@aistudy/ui";
import type {
  Cs408PageOutcome,
  Cs408TcpClaim,
  FormulaPeekCard,
  HintPublicState,
  LF1Finding,
  ProblemEnvelope,
  WorkbenchAssistKind,
  WorkbenchDraftMode,
  WorkbenchSubject,
} from "../workbench-contract";
import { COURSE_CATALOG, courseForSubject } from "../studio-course-scope";
import {
  ExamConfidenceBar,
  ExamConfidenceContrastCard,
  type ExamEstimatedScore,
} from "../exam-confidence-contrast";
import { DogEarTheoremPeek } from "./dog-ear-theorem-peek";
import { ErrorMicroscopePanel } from "./error-microscope-panel";
import type { CustomPhotoDraft } from "./use-workbench-draft";

function PhotoLine({ label, value, placeholder, onChange, photo, index, wrong }: {
  label: string; value: string; placeholder: string; onChange: (value: string) => void;
  photo: CustomPhotoDraft; index?: number; wrong: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const box = index === undefined ? undefined : photo.stepBoxes?.[index];
  function insert(symbol: string) {
    const field = input.current!;
    let start = field.selectionStart ?? value.length;
    let end = field.selectionEnd ?? start;
    const pair = symbol === "()";
    if (start === end && !pair && "+-".includes(symbol)) {
      if (/[+−-]/.test(value[start] ?? "")) end++;
      else if (/[+−-]/.test(value[start - 1] ?? "")) start--;
    }
    const replacement = pair ? "(" + value.slice(start, end) + ")" : symbol;
    onChange(value.slice(0, start) + replacement + value.slice(end));
    field.focus({ preventScroll: true });
    const caret = start + replacement.length - Number(pair);
    requestAnimationFrame(() => field.setSelectionRange(caret, caret));
  }
  return <div className="min-w-0 space-y-1" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setEditing(false);
  }}>
    {editing && <svg role="img" aria-label={box ? "识别对应行，位置仅供核对" : "核对原图"}
      className="max-h-[14dvh] w-full" viewBox={box
        ? `${box.x0 * photo.width / 1000} ${box.y0 * photo.height / 1000} ${(box.x1-box.x0) * photo.width / 1000} ${(box.y1-box.y0) * photo.height / 1000}`
        : `0 0 ${photo.width} ${photo.height}`}>
      <image href={photo.url} width={photo.width} height={photo.height} />
    </svg>}
    {wrong && <p className="font-medium text-vermilion">先核对这一行</p>}
    <input ref={input} type="text" aria-label={label} aria-invalid={wrong} placeholder={placeholder} value={value}
      onFocus={event => {
        setEditing(true);
        const field = event.currentTarget;
        requestAnimationFrame(() => { if (document.activeElement === field) field.scrollIntoView?.({ block: "center" }); });
      }}
      onChange={event => onChange(event.target.value)}
      className="min-h-11 w-full min-w-0 rounded-ctl bg-studio-paper px-3 font-mono text-base text-text aria-invalid:ring-2 aria-invalid:ring-vermilion" />
    {value && <MathFormulaBlock formula={value} className="text-base" />}
    {editing && <div role="group" aria-label="修正符号" className="grid grid-cols-5 gap-1">
      {["+", "-", "^", "_", "()"].map(symbol => <button key={symbol} type="button"
        className="min-h-11 rounded-ctl bg-studio-panel font-mono text-base text-studio-pine"
        onPointerDown={e => e.preventDefault()} onClick={() => insert(symbol)}>{symbol}</button>)}
    </div>}
  </div>;
}

export type ClosedBookAttemptSlice = Readonly<{
  quickCheck?: boolean;
  problem: ProblemEnvelope | null;
  loadingProblem: boolean;
  isOffline: boolean;
  systemError: string | null;
  verifiedByRules: boolean;
  submitting: boolean;
  finding: LF1Finding | null;
  canEarnSolid: boolean;
  assistKind: WorkbenchAssistKind;
  hintState: HintPublicState;
  hintBusy: boolean;
  hintBlockedReason: string | null;
  cornerPeeling: boolean;
  peekCard: FormulaPeekCard | null;
  pendingFollowUpProblemId: string | null;
  companionFeedback: string | null;
}>;

export type ClosedBookDraftSlice = Readonly<{
  draftMode: WorkbenchDraftMode;
  ipadInkMode: boolean;
  leftHand: boolean;
  paperImageUrl: string;
  customPhoto: CustomPhotoDraft | null;
  samplePaperLines: readonly string[];
  ocrSign: "-" | "+";
  ocrStripOpen: boolean;
  showComparePhoto: boolean;
  restoredDraftNotice: boolean;
  typedSteps: readonly string[];
  limitValue: string;
  canUndo: boolean;
  canRedo: boolean;
  cs408Claims: readonly Cs408PageOutcome[];
  cs408TcpClaims: readonly Cs408TcpClaim[];
  cs408TcpInvalid: boolean;
  photoBlindBusy?: boolean;
  photoBlindError?: string | null;
  photoBlindUncertainties?: readonly string[];
  estimatedScore?: ExamEstimatedScore | null;
}>;

export type ClosedBookActionsSlice = Readonly<{
  onChangeDraftMode: (mode: WorkbenchDraftMode, ipad?: boolean) => void;
  onToggleLeftHand: () => void;
  onExitIpad: () => void;
  onToggleOcrStrip: () => void;
  onPickOcrGlyph: (glyph: string) => void;
  onReportMisaligned: () => void;
  onToggleComparePhoto: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onChangeStep: (idx: number, val: string) => void;
  onInsertStepAfter: (idx: number) => void;
  onRemoveStep: (idx: number) => void;
  onAddStep: () => void;
  onChangeLimitValue: (val: string) => void;
  onApplyPreset: (preset: StepListPresetKind) => void;
  onChangeCs408Claim: (idx: number, val: Cs408PageOutcome) => void;
  onChangeCs408TcpClaim: (idx: number, val: Cs408TcpClaim) => void;
  onCs408TcpValidationChange: (invalid: boolean) => void;
  onSubmitVerify: () => void;
  onRequestHint: (voluntaryNoIdea?: boolean, confirmedFull?: boolean) => void;
  onConfirmPeel: () => Promise<void>;
  onClosePeel: () => void;
  onLockSampleDemo: () => void;
  onAskCompanion: (prompt: string) => void;
  onSwitchProblem: (subject: WorkbenchSubject, problemId?: string, quickCheck?: boolean) => void;
  onParkDoubt: (text: string) => void;
  onSelectEstimatedScore?: (score: ExamEstimatedScore) => void;
  onRetryBlindPhoto?: () => void;
  onManualPhoto?: () => void;
}>;

export type ClosedBookShutterProps = {
  attempt: ClosedBookAttemptSlice;
  draft: ClosedBookDraftSlice;
  actions: ClosedBookActionsSlice;
  suppressPrimary: boolean;
};

function QuickCheckPrompt() {
  const [elapsed, setElapsed] = useState(false);
  const note = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    note.current?.scrollIntoView?.({ block: "center" });
    const timer = window.setTimeout(() => setElapsed(true), 20_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <p ref={note} role="status" className="mb-2 text-ui font-medium text-studio-pine">
    {elapsed ? "按自己的节奏继续，时间不影响判分。" : "20 秒小测 · 独立写出关键一步和终值，可以继续用纸笔。"}
  </p>;
}

/**
 * V20 Grouped-Props In-Place Closed-Book Exam Paper (<=360 LOC, replacing 47 flat props!):
 * - Whole-paper CLS=0 top-right dog-ear theorem peek.
 * - Mounts personal `<ErrorMicroscopePanel>` directly inside `first-error` findings (strictly D-06 zero answer leak!).
 * - Supports confirmed blind transcription strip for uploaded photos AND `ipad_ink` handwritten drafts.
 * - Includes `key={problem.problemId}` on `<TraceTable408>` and 1-click "暂存疑问".
 */
export function ClosedBookShutter({ attempt, draft, actions, suppressPrimary }: ClosedBookShutterProps) {
  const [draftMenuOpen, setDraftMenuOpen] = useState(false);
  const [familyMenuOpen, setFamilyMenuOpen] = useState(false);
  const [noIdeaOpen, setNoIdeaOpen] = useState(false);
  const [askedPills, setAskedPills] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setAskedPills({});
  }, [attempt.problem?.problemId, attempt.finding]);

  useEffect(() => {
    if (!draftMenuOpen && !familyMenuOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDraftMenuOpen(false);
        setFamilyMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [draftMenuOpen, familyMenuOpen]);

  const { problem, loadingProblem, isOffline, systemError, verifiedByRules, submitting, finding, canEarnSolid, assistKind, hintState, hintBusy, hintBlockedReason, cornerPeeling, peekCard, pendingFollowUpProblemId, companionFeedback } = attempt;
  const isMath = problem?.subject !== "cs408_pages" && problem?.subject !== "cs408_tcp";
  const offerQuickCheck = Boolean(draft.customPhoto && problem?.mathPrompt && finding?.kind === "valid" && finding.mark === "○");
  const read = draft.customPhoto?.firstRead;
  const untouched = read && read.originalToken === problem?.sessionToken && read.finalAnswer === draft.limitValue &&
    read.steps.length === draft.typedSteps.length && read.steps.every((s, i) => s === draft.typedSteps[i]);
  const errorExpression = finding?.kind === "first-error" ? finding.rows.find(row => row.state === "first-error")?.expression : null;
  const showHintLadder = Boolean(finding && finding.kind !== "valid") || hintState.unlockedLevel > 0;
  const firstErrorPaperBbox =
    !draft.customPhoto && finding?.kind === "first-error" && finding.anchor.kind === "paper_bbox"
      ? finding.anchor.bbox
      : null;
  const dependentPaperBboxes =
    !draft.customPhoto && finding?.kind === "first-error" && finding.anchor.kind === "paper_bbox" && problem?.mathPrompt
      ? problem.mathPrompt.samplePaperDraft.stepBboxes.slice(finding.anchor.rowIndex + 1)
      : [];

  const activeCourse = courseForSubject(problem?.subject);
  const families = COURSE_CATALOG[activeCourse].families;

  return (
    <PrimaryActionLayer suppressed={Boolean(suppressPrimary || systemError || loadingProblem)}>
      <section
        aria-label="闭卷独立验算纸"
        data-testid="closed-book-shutter"
        className="relative mx-auto w-full max-w-[780px] px-4 pb-16 pt-6 sm:px-8 animate-enter"
      >
        <div className="v19-hair-b mb-5 flex flex-wrap items-center justify-between gap-2 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ui font-medium text-text-2">
              {finding?.kind === "valid"
                ? finding.revealedConceptLabel
                : problem?.blindDomainLabel ?? "正在准备闭卷题…"}
            </span>
            {systemError || isOffline ? (
              <span className="rounded-pill bg-studio-well px-2.5 py-0.5 text-cap text-text-2">
                {isOffline ? "离线待核对" : "暂未连通"}
              </span>
            ) : (
              <VerificationBadge verified={verifiedByRules} detail={problem?.verificationScopeDetail} />
            )}
          </div>

          {/* Decluttered Exam Controls: Single Refresh + On-Demand Family Picker (zero noisy pill wall!) */}
          <div className="relative flex items-center gap-1.5">
            <button
              type="button"
              data-testid="closed-family-menu-btn"
              aria-haspopup="menu"
              aria-expanded={familyMenuOpen}
              onClick={() => setFamilyMenuOpen(v => !v)}
              className="inline-flex min-h-8 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-studio-well hover:text-text"
            >
              <span>换题型</span>
              <ChevronDown size={12} aria-hidden="true" />
            </button>
            {familyMenuOpen ? (
              <>
                <button
                  type="button"
                  aria-label="关闭题型菜单"
                  onClick={() => setFamilyMenuOpen(false)}
                  className="fixed inset-0 z-20 bg-transparent"
                />
                <div
                  role="menu"
                  className="v19-elevated absolute right-0 top-[calc(100%+6px)] z-30 w-[180px] space-y-0.5 rounded-[12px] p-1.5"
                >
                  {families.map(fam => {
                    const activeFam = problem?.subject === fam.subject;
                    return (
                      <button
                        key={fam.subject}
                        type="button"
                        role="menuitem"
                        data-testid={`closed-family-${fam.subject}`}
                        onClick={() => {
                          setFamilyMenuOpen(false);
                          actions.onSwitchProblem(fam.subject, fam.defaultProblemId);
                        }}
                        className={`flex min-h-9 w-full items-center justify-between rounded-md px-2.5 text-left text-cap ${
                          activeFam ? "bg-studio-pine-soft font-semibold text-studio-pine" : "text-text hover:bg-studio-well"
                        }`}
                      >
                        <span>{fam.shortLabel}</span>
                        {activeFam ? <Check size={12} aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => actions.onSwitchProblem(problem?.subject ?? "math_lf1")}
              className="inline-flex min-h-8 items-center gap-1 rounded-pill bg-studio-well px-2.5 text-cap font-medium text-text-2 hover:text-studio-pine"
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>换一题</span>
            </button>
          </div>
        </div>

        {companionFeedback ? (
          <div
            role="status"
            data-testid="closed-book-companion-strip"
            className="mb-4 border-l-2 border-l-studio-pine pl-3.5 text-ui leading-relaxed text-text-2 animate-enter"
          >
            {companionFeedback}
          </div>
        ) : null}

        {loadingProblem || !problem ? (
          <div className="space-y-3 py-8">
            <div className="h-6 w-2/3 rounded-md bg-studio-well" />
            <div className="h-16 w-full rounded-[12px] bg-studio-well" />
          </div>
        ) : (
          <div className="space-y-5">
            {draft.restoredDraftNotice ? (
              <p role="status" data-testid="draft-restored-notice" className="text-cap text-studio-pine">
                {canEarnSolid
                  ? "已恢复本课上次未交卷的草稿，可接着修改或直接核对。"
                  : "已恢复上次的草稿。这次订正只计练习，不算独立通过。"}
              </p>
            ) : null}

            <div className="relative">
              {!problem.capturedPromptText && finding?.kind !== "valid" ? (
                <DogEarTheoremPeek
                  disabled={loadingProblem || submitting || hintBusy || isOffline || Boolean(systemError)}
                  canEarnSolid={canEarnSolid}
                  assistKind={assistKind}
                  peeking={cornerPeeling}
                  peekCard={peekCard}
                  followUpProblemId={pendingFollowUpProblemId}
                  onConfirmPeel={actions.onConfirmPeel}
                  onClosePeel={actions.onClosePeel}
                />
              ) : null}
              {attempt.quickCheck && !finding && canEarnSolid && <QuickCheckPrompt key={problem.problemId} />}
              <p className="pr-14 font-serif text-[17.5px] font-medium leading-relaxed text-text sm:pr-44">
                {problem.leadText}
              </p>
              {problem.capturedPromptText ? (
                <div
                  data-testid="captured-unverified-prompt"
                  className="v19-well mt-3 overflow-x-auto px-4 py-3 font-[family-name:var(--font-math)] text-[18px] text-text"
                >
                  {problem.capturedPromptText}
                </div>
              ) : problem.mathPrompt ? (
                <div
                  aria-label="极限算式"
                  className="v19-well mt-3 flex flex-wrap items-center gap-3 overflow-x-auto px-5 py-4 font-[family-name:var(--font-math)] text-[21px] text-text"
                >
                  <span className="inline-flex flex-col items-center leading-tight">
                    <span>lim</span>
                    <span className="text-[13px] text-text-2">x → {problem.mathPrompt.approachPoint}</span>
                  </span>
                  <span className="inline-flex flex-col items-center leading-tight">
                    <span className="border-b-[1.5px] border-ink px-2 pb-0.5">{problem.mathPrompt.numeratorPretty}</span>
                    <span className="px-2 pt-0.5">{problem.mathPrompt.denominatorPretty}</span>
                  </span>
                </div>
              ) : problem.cs408TcpPrompt ? (
                <div className="v19-well mt-3 overflow-x-auto px-4 py-3 font-mono text-read tabular-nums text-text">
                  {problem.cs408TcpPrompt.sequenceSummary}
                </div>
              ) : problem.cs408Prompt ? (
                <div className="v19-well mt-3 overflow-x-auto px-4 py-3 font-mono text-read tabular-nums text-text">
                  {problem.cs408Prompt.sequenceSummary}
                </div>
              ) : null}
            </div>

            {isMath && (problem.mathPrompt || problem.capturedPromptText) ? (
              <div className="space-y-3.5">
                {problem.mathPrompt ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative">
                      <button
                        type="button"
                        data-testid="draft-mode-btn"
                        aria-haspopup="menu"
                        aria-expanded={draftMenuOpen}
                        onClick={() => setDraftMenuOpen(v => !v)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-pill bg-studio-well px-3 text-cap font-medium text-text hover:text-studio-pine"
                      >
                        <span className="text-text-3">作答：</span>
                        <span>{draft.ipadInkMode ? "iPad 手写" : draft.draftMode === "typed" ? "打字分步" : "纸上草稿"}</span>
                        <ChevronDown size={13} aria-hidden="true" />
                      </button>
                      {draftMenuOpen ? (
                        <>
                          <button
                            type="button"
                            aria-label="关闭作答方式菜单"
                            onClick={() => setDraftMenuOpen(false)}
                            className="fixed inset-0 z-20 cursor-default"
                          />
                          <div
                            role="menu"
                            data-testid="draft-mode-menu"
                            className="v19-elevated absolute left-0 top-[calc(100%+6px)] z-30 w-[164px] space-y-0.5 rounded-[12px] p-1.5"
                          >
                            {(
                              [
                                { id: "typed", label: "打字分步（可拿 ●）", active: !draft.ipadInkMode && draft.draftMode === "typed" },
                                { id: "ipad", label: "iPad 手写（可拿 ●）", active: draft.ipadInkMode },
                                ...(!problem.problemId.startsWith("custom_") || draft.customPhoto
                                  ? [
                                      {
                                        id: "paper" as const,
                                        label: draft.customPhoto ? "实拍草稿" : "10 秒划错示例（记 ○）",
                                        active: !draft.ipadInkMode && draft.draftMode !== "typed",
                                      },
                                    ]
                                  : []),
                              ] as const
                            ).map(opt => (
                              <button
                                key={opt.id}
                                type="button"
                                role="menuitem"
                                data-testid={`draft-mode-opt-${opt.id}`}
                                onClick={() => {
                                  setDraftMenuOpen(false);
                                  if (opt.id === "ipad") {
                                    actions.onChangeDraftMode("ipad_ink", true);
                                  } else if (opt.id === "paper") {
                                    if (!draft.customPhoto) actions.onLockSampleDemo();
                                    actions.onChangeDraftMode("paper", false);
                                  } else {
                                    actions.onChangeDraftMode(opt.id, false);
                                  }
                                }}
                                className={`flex min-h-9 w-full items-center justify-between rounded-md px-2.5 text-left text-cap ${
                                  opt.active ? "bg-studio-pine-soft font-semibold text-studio-pine" : "text-text hover:bg-studio-well"
                                }`}
                              >
                                <span>{opt.label}</span>
                                {opt.active ? <Check size={12} aria-hidden="true" /> : null}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : null}
                    </div>

                    {!draft.ipadInkMode && draft.draftMode === "typed" && !draft.customPhoto && !problem.problemId.startsWith("custom_") ? (
                      <button
                        type="button"
                        data-testid="open-sample-demo-btn"
                        onClick={() => {
                          actions.onLockSampleDemo();
                          actions.onChangeDraftMode("paper", false);
                        }}
                        className="min-h-8 text-cap text-text-3 underline underline-offset-4 hover:text-studio-pine"
                      >
                        看 10 秒划错示例（本题记 ○）
                      </button>
                    ) : null}

                    {(finding || draft.ocrStripOpen) && !draft.ipadInkMode && draft.draftMode === "paper" && problem.subject === "math_lf1" ? (
                      <button
                        type="button"
                        onClick={actions.onToggleOcrStrip}
                        className="min-h-8 rounded-pill bg-studio-well px-3 text-cap font-medium text-text hover:text-studio-pine"
                      >
                        改字不算错
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {draft.ipadInkMode ? (
                  <div className="space-y-3">
                    <IpadInkCanvas
                      leftHand={draft.leftHand}
                      onToggleLeftHand={actions.onToggleLeftHand}
                      onToggleAsk={() => undefined}
                      onExitIpadMode={actions.onExitIpad}
                      hasFirstErrorOverlay={finding?.kind === "first-error"}
                      firstErrorStepNumber={finding?.kind === "first-error" ? finding.firstStepNumber : null}
                    />
                    <div data-testid="ink-confirm-strip" className="v19-well space-y-2 p-3 text-cap">
                      <p className="font-medium text-studio-pine">核对识别出的关键步骤（确认后立即按规则判分，可独立拿 ●）：</p>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={draft.typedSteps[0] ?? ""}
                          onChange={e => actions.onChangeStep(0, e.target.value)}
                          placeholder="手写关键化简步，如 x + 2"
                          aria-label="手写转录化简步骤"
                          className="min-h-9 flex-1 rounded-ctl bg-studio-paper px-3 font-mono text-ui text-text"
                        />
                        <input
                          type="text"
                          value={draft.limitValue}
                          onChange={e => actions.onChangeLimitValue(e.target.value)}
                          placeholder="终值"
                          aria-label="手写转录终值"
                          className="min-h-9 w-24 rounded-ctl bg-studio-paper px-3 font-mono text-ui text-text"
                        />
                      </div>
                    </div>
                  </div>
                ) : draft.draftMode === "paper" ? (
                  <div className="space-y-3">
                    <div className="v19-dark-photo-soft">
                      <DraftVermilionStage
                        imageUrl={draft.paperImageUrl}
                        imageWidth={draft.customPhoto?.width ?? 500}
                        imageHeight={draft.customPhoto?.height ?? 264}
                        firstErrorStepNumber={finding?.kind === "first-error" ? finding.firstStepNumber : null}
                        firstErrorBbox={firstErrorPaperBbox}
                        dependentBboxes={dependentPaperBboxes}
                        ocrSuspectBbox={!draft.customPhoto && draft.ocrStripOpen ? problem.mathPrompt?.samplePaperDraft.suspectToken.bbox : null}
                        onReportMisaligned={actions.onReportMisaligned}
                      />
                      {!draft.customPhoto && draft.ocrStripOpen ? (
                        <InlineTranscriptionStrip
                          stepNumber={2}
                          currentGlyph={draft.ocrSign === "+" ? "+" : "−"}
                          candidates={["−", "+"]}
                          onClose={actions.onToggleOcrStrip}
                          onPickGlyph={actions.onPickOcrGlyph}
                        />
                      ) : null}
                    </div>
                    {draft.customPhoto ? (
                      <div data-testid="photo-blind-confirm-strip" className="v19-well space-y-2 p-3 text-cap">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-medium text-studio-pine">
                            {draft.photoBlindBusy
                              ? "正在识别。你可以直接填写，识别结果不会覆盖你输入的内容。"
                              : draft.photoBlindError
                                ? "请核对照片上的步骤"
                                : "请对照照片核对步骤和结果，识别错的地方可以直接改。"}
                          </p>
                          {draft.photoBlindBusy && actions.onManualPhoto && (
                            <button type="button" onClick={actions.onManualPhoto}
                              className="min-h-11 text-sm font-medium text-studio-pine underline underline-offset-4">
                              不等识别，手动填写
                            </button>
                          )}
                          {draft.photoBlindError && actions.onRetryBlindPhoto && !draft.photoBlindBusy ? (
                            <button
                              type="button"
                              data-testid="retry-blind-photo-btn"
                              onClick={actions.onRetryBlindPhoto}
                              className="min-h-8 rounded-pill border border-line-strong bg-surface px-3 text-micro font-medium text-text hover:text-studio-pine"
                            >
                              重试盲认
                            </button>
                          ) : null}
                        </div>
                        {draft.photoBlindError ? (
                          <p role="alert" data-testid="photo-blind-error" className="text-micro text-danger">
                            {draft.photoBlindError}
                          </p>
                        ) : null}
                        {draft.photoBlindUncertainties?.length ? (
                          <p className="text-micro text-text-2">
                            待你一眼确认：{draft.photoBlindUncertainties.join("；")}
                          </p>
                        ) : null}
                        <div className="space-y-1.5">
                          {(draft.typedSteps.length ? draft.typedSteps : [""]).map((stepVal, stepIdx) => (
                            <PhotoLine key={stepIdx} photo={draft.customPhoto!} index={stepIdx} value={stepVal}
                              wrong={Boolean(errorExpression && finding?.kind === "first-error" && finding.firstStepNumber === stepIdx + 2 &&
                                errorExpression.replace(/\s/g, "") === stepVal.replace(/\s/g, ""))}
                              onChange={value => actions.onChangeStep(stepIdx, value)}
                              placeholder={stepIdx === 0 ? "确认照片里的关键化简步" : `第 ${stepIdx + 1} 步推导`}
                              label={stepIdx === 0 ? "实拍照片转录化简步骤" : `实拍照片第 ${stepIdx + 1} 步`}
                            />
                          ))}
                          <div className="space-y-1">
                            <PhotoLine photo={draft.customPhoto} value={draft.limitValue} onChange={actions.onChangeLimitValue}
                              label="实拍照片转录终值" placeholder="终值" wrong={Boolean(errorExpression?.startsWith("极限值"))} />
                            <button
                              type="button"
                              onClick={actions.onAddStep}
                              className="min-h-11 rounded-pill border border-line-strong bg-surface px-3 text-cap font-medium text-text-2 hover:text-text"
                            >
                              + 补一行步骤
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-micro text-text-3">
                        示例只记为练习 ○。换一道新题，独立完成后再点亮 ●。
                      </p>
                    )}
                  </div>
                ) : draft.draftMode === "typed" ? (
                  <div className="v19-well p-3">
                    <StepListEditor
                      key={problem.problemId}
                      problemDisplay={
                        problem.mathPrompt
                          ? `lim(x→${problem.mathPrompt.approachPoint}) (${problem.mathPrompt.numeratorPretty}) / (${problem.mathPrompt.denominatorPretty})`
                          : undefined
                      }
                      steps={draft.typedSteps}
                      limitValue={draft.limitValue}
                      verdicts={finding?.rows}
                      canUndo={draft.canUndo}
                      canRedo={draft.canRedo}
                      onUndo={actions.onUndo}
                      onRedo={actions.onRedo}
                      onChangeStep={actions.onChangeStep}
                      onInsertStepAfter={actions.onInsertStepAfter}
                      onRemoveStep={actions.onRemoveStep}
                      onAddStep={actions.onAddStep}
                      onChangeLimitValue={actions.onChangeLimitValue}
                      onSubmitShortcut={actions.onSubmitVerify}
                      onApplyPreset={actions.onApplyPreset}
                    />
                  </div>
                ) : (
                  <StepFallbackList
                    rows={
                      finding?.rows ??
                      draft.samplePaperLines.map((line, idx) => ({
                        stepNumber: idx + 1,
                        expression: line,
                        state: idx === 1 ? "first-error" : idx > 1 ? "dependent" : "valid",
                        label: idx === 1 ? "首个错步" : idx > 1 ? "受第 2 步影响，暂不判错" : "原题",
                      }))
                    }
                    reasonNote={finding?.kind === "first-error" ? finding.overlayFallbackReason : undefined}
                    comparePhotoUrl={draft.paperImageUrl}
                    comparePhotoWidth={draft.customPhoto?.width ?? 500}
                    comparePhotoHeight={draft.customPhoto?.height ?? 264}
                    showComparePhoto={draft.showComparePhoto}
                    onToggleComparePhoto={actions.onToggleComparePhoto}
                  />
                )}
              </div>
            ) : problem.cs408TcpPrompt ? (
              <TraceTable408Tcp
                key={problem.problemId}
                premiseLine={problem.cs408TcpPrompt.premiseLine}
                rows={problem.cs408TcpPrompt.rows}
                values={draft.cs408TcpClaims}
                verdicts={finding?.rows}
                onValidationChange={actions.onCs408TcpValidationChange}
                onChangeValue={actions.onChangeCs408TcpClaim}
              />
            ) : problem.cs408Prompt ? (
              <TraceTable408
                key={problem.problemId}
                premiseLine={problem.cs408Prompt.premiseLine}
                rows={problem.cs408Prompt.rows}
                values={draft.cs408Claims}
                verdicts={finding?.rows}
                onChangeValue={actions.onChangeCs408Claim}
              />
            ) : null}

            {actions.onSelectEstimatedScore && !attempt.quickCheck ? (
              <ExamConfidenceBar
                selected={draft.estimatedScore ?? null}
                onSelect={actions.onSelectEstimatedScore}
                transcribing={draft.photoBlindBusy}
              />
            ) : null}

            {/* Sacred Vermilion / Verified Calm Finding Band + Personal Error Microscope */}
            {finding ? (
              <section
                aria-live="polite"
                data-testid="finding-card"
                data-finding-kind={finding.kind}
                className={`border-l-[3px] py-2.5 pl-4 ${
                  finding.kind === "first-error"
                    ? "border-l-vermilion bg-vermilion-soft/55 pr-3"
                    : finding.kind === "valid"
                      ? "border-l-verified bg-verified-soft/75 pr-3"
                      : "border-l-ocr-uncertain bg-ocr-uncertain-soft/75 pr-3"
                }`}
              >
                <h3
                  className={`text-read font-semibold ${
                    finding.kind === "first-error"
                      ? "text-vermilion"
                      : finding.kind === "valid"
                        ? "text-verified"
                        : "text-ocr-uncertain"
                  }`}
                >
                  {finding.title}
                </h3>
                <p className="mt-1 font-serif text-ui leading-relaxed text-text">
                  {finding.kind === "first-error"
                    ? finding.plainReason
                    : finding.kind === "valid"
                      ? finding.reason
                      : finding.message}
                </p>
                {finding.kind === "first-error" || finding.kind === "valid" ? (
                  <ExamConfidenceContrastCard
                    estimatedScore={draft.estimatedScore ?? null}
                    finding={finding}
                  />
                ) : null}
                {finding.kind === "first-error" && finding.errorProbeSeed ? (
                  <ErrorMicroscopePanel seed={finding.errorProbeSeed} />
                ) : null}
                {finding.kind === "first-error" ? (
                  <div
                    data-testid="epistemic-followup-pills"
                    data-ink-owner="ai"
                    data-epistemic-tier="zero-weight-hint"
                    className="mt-3 space-y-1.5 border-l-2 border-dashed border-line-strong pl-3 text-cap"
                  >
                    <p className="text-micro text-text-3">受助免打字追问 · 本轮不计入独立掌握</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {(isMath
                        ? [
                            { id: "premise", label: "说人话点破前提", prompt: "请用大白话一句话点破我这一步漏掉了什么前提条件，不要直接告诉我最终答案" },
                            { id: "equiv", label: "为什么这步不等价", prompt: "我写的这一步为什么和上一步不等价？请指出断链位置，不要给最终答案" },
                            { id: "counter", label: "给个最小数字反例", prompt: "请给我一个最简单的具体数字反例，让我一眼看出这一步算偏了，不要直接给原题答案" },
                          ]
                        : [
                            { id: "premise", label: "哪条页表或计网规则拦住了", prompt: "请用大白话一句话点破我这一拍违反了哪条页表/指针或 TCP 状态转移规则，不要直接给最终答案" },
                            { id: "equiv", label: "前一拍状态怎么传过来的", prompt: "请帮我核对进入这一拍之前的寄存器/页框或窗口阈值状态，不要直接给最终答案" },
                            { id: "counter", label: "给个最小跟踪反例", prompt: "请给我一个最小的单步输入反例说明为什么我填的状态不成立，不要直接给原题答案" },
                          ]
                      ).map((pill, pIdx) => {
                        const alreadyAsked = Boolean(askedPills[pill.id]);
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            disabled={alreadyAsked}
                            onClick={() => {
                              setAskedPills(prev => ({ ...prev, [pill.id]: true }));
                              actions.onAskCompanion(pill.prompt);
                            }}
                            className={`min-h-9 rounded-pill border border-line-strong bg-surface px-3.5 text-micro font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-55 ${
                              pIdx === 0 ? "text-studio-pine hover:bg-studio-pine-soft" : "text-text-2 hover:text-studio-pine"
                            }`}
                          >
                            {alreadyAsked ? `${pill.label} · 已追问` : pill.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}

            {showHintLadder ? (
              <HintLadderV5
                unlockedLevel={hintState.unlockedLevel}
                hints={hintState.hints}
                earliestNextUnlockAt={hintState.earliestNextUnlockAt}
                dwellMs={hintState.dwellMs}
                alreadyOnPracticeTrack={!canEarnSolid}
                busy={hintBusy}
                blockedReason={hintBlockedReason}
                onRequestNextHint={confirmedFull => actions.onRequestHint(false, Boolean(confirmedFull))}
              />
            ) : null}

            {/* Commit Bar: Strictly <= 1 solid PrimaryActionButton */}
            <div className="v19-hair-t flex flex-wrap items-center justify-between gap-3 pt-4">
              <div className="flex flex-wrap items-center gap-3 text-cap text-text-2">
                {!finding && hintState.unlockedLevel === 0 ? (
                  <button
                    type="button"
                    onClick={() => setNoIdeaOpen(v => !v)}
                    className="min-h-8 font-medium text-text-2 underline underline-offset-4 hover:text-text"
                  >
                    完全没思路
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() =>
                    actions.onParkDoubt(`闭卷卡点（${problem.blindDomainLabel}）：${problem.leadText.slice(0, 32)}`)
                  }
                  className="inline-flex min-h-8 items-center gap-1 text-text-3 hover:text-studio-pine"
                >
                  <HelpCircle size={12} aria-hidden="true" />
                  <span>记入疑问</span>
                </button>
                <span className="inline-flex items-center gap-1">
                  {!verifiedByRules ? (
                    <>
                      <span>暂未经过规则核对 · 做完记 </span>
                      <MasteryDot solid={false} />
                    </>
                  ) : draft.customPhoto && finding?.kind === "valid" && finding.mark === "●" ? (
                    <span>首次独立核对通过 ●</span>
                  ) : draft.customPhoto && !(untouched && canEarnSolid) ? (
                    <>
                      <span>照片核对只记为练习 </span>
                      <MasteryDot solid={false} />
                    </>
                  ) : canEarnSolid ? (
                    <>
                      <span>独立一次做对点亮 </span>
                      <MasteryDot solid />
                    </>
                  ) : assistKind === "formula_lookup" && hintState.unlockedLevel === 0 ? (
                    <>
                      <span>已掀角查公式 · 做通后记 </span>
                      <MasteryDot solid={false} />
                    </>
                  ) : (
                    <>
                      <span>已看提示或重改 · 做通后记 </span>
                      <MasteryDot solid={false} />
                    </>
                  )}
                </span>
              </div>

              {finding?.kind === "valid" ? (
                <PrimaryActionButton
                  data-craft-trigger="next"
                  onClick={() => actions.onSwitchProblem(problem.subject, undefined, offerQuickCheck)}
                >
                  {offerQuickCheck ? "做一道 20 秒同类小测" : "换一道新变式自己做"}
                </PrimaryActionButton>
              ) : (
                <PrimaryActionButton
                  data-craft-trigger="verify"
                  disabled={Boolean(draft.photoBlindBusy) || (problem.subject === "cs408_tcp" && draft.cs408TcpInvalid)}
                  busy={submitting}
                  onClick={actions.onSubmitVerify}
                >
                  {submitting ? "正在核对步骤…" : finding ? "改完再看一次" : "看我哪步错了"}
                </PrimaryActionButton>
              )}
            </div>

            {noIdeaOpen ? (
              <div className="v19-well flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-cap text-text-2">
                <span>卡住很正常，别瞎蒙破坏手感：先领第 1 条方向提示，写了一半的草稿完整保留（本题记 ○ 练过，48 小时后换新题再冲 ●）。</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setNoIdeaOpen(false);
                      actions.onRequestHint(true, false);
                    }}
                    className="min-h-8 rounded-pill bg-studio-pine px-3 font-semibold text-studio-on-pine"
                  >
                    领第 1 级方向
                  </button>
                  <button type="button" onClick={() => setNoIdeaOpen(false)} className="min-h-8 hover:text-text">
                    再想想
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </PrimaryActionLayer>
  );
}
