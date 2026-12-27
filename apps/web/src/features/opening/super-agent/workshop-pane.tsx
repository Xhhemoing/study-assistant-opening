"use client";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Layers,
  Sparkles,
  X,
} from "lucide-react";
import {
  type AgentRunSnapshot,
  blindQuizCheckResponseSchema,
  type AgentStepArtifactRef,
  type AgentStepCitation,
  type AgentStepSnapshot,
  type AssistantProposalRecord,
  type BlindQuizPublicQuestion,
} from "@aistudy/contracts";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { LearningProse } from "../assistant/learning-prose";
import { SuperAgentProposalCard } from "./proposal-card";
import { checkBlindQuiz, saveOpeningCard } from "./api";
import { sourceViewerHref } from "../inbox/source-viewer";
import { conversationObjectHref } from "../assistant/conversation-links";
import { safeRandomUUID } from "../../../lib/client-crypto";

export type CandidateCardPreview = { front: string; back: string };

export type WorkshopArtifact =
  | {
      kind: "citation";
      stepJobId?: string;
      title: string;
      citation: AgentStepCitation;
      conversationId?: string;
    }
  | {
      kind: "blind_quiz";
      stepJobId?: string;
      runId?: string;
      title: string;
      summaryText: string;
      questions: BlindQuizPublicQuestion[];
    }
  | {
      kind: "sprint_draft";
      stepJobId?: string;
      title: string;
      headline?: string;
      summaryText: string;
      citations: AgentStepCitation[];
      proposals: AssistantProposalRecord[];
    }
  | {
      kind: "candidate_cards";
      stepJobId?: string;
      runId?: string;
      title: string;
      count?: number;
      summaryText: string;
      proposals: AssistantProposalRecord[];
      cards?: CandidateCardPreview[];
    }
  | {
      kind: "learning_receipt";
      stepJobId?: string;
      title: string;
      step: AgentStepSnapshot;
      artifactRef?: AgentStepArtifactRef;
    }
  | {
      kind: "proposal";
      title: string;
      proposal: AssistantProposalRecord;
    };

export function selectStepProposals(
  step: AgentStepSnapshot,
  proposals: readonly AssistantProposalRecord[],
): AssistantProposalRecord[] {
  return proposals.filter(
    item =>
      step.result?.proposalIds.includes(item.id) ||
      (step.stepKind === "sprint_draft" && item.tool.name === "propose_plan_change"),
  );
}

export function buildStepWorkshopArtifact(
  step: AgentStepSnapshot,
  proposals: readonly AssistantProposalRecord[],
  conversationId: string,
): WorkshopArtifact {
  const stepProposals = selectStepProposals(step, proposals);

  if (step.stepKind === "blind_quiz") {
    return {
      kind: "blind_quiz",
      stepJobId: step.jobId,
      runId: step.runId,
      title: step.title,
      summaryText: step.result?.summaryText ?? "",
      questions: step.result?.blindQuizQuestions ?? [],
    };
  }
  if (step.stepKind === "sprint_draft") {
    return {
      kind: "sprint_draft",
      stepJobId: step.jobId,
      title: step.title,
      headline: step.result?.sprintHeadline,
      summaryText: step.result?.summaryText ?? "",
      citations: step.result?.citations ?? [],
      proposals: stepProposals,
    };
  }
  if (step.stepKind === "candidate_cards") {
    return {
      kind: "candidate_cards",
      stepJobId: step.jobId,
      runId: step.runId,
      title: step.title,
      count: step.result?.candidateCardCount,
      summaryText: step.result?.summaryText ?? "",
      proposals: stepProposals,
      cards: step.result?.candidateCards,
    };
  }
  if (step.result?.citations[0]) {
    return {
      kind: "citation",
      stepJobId: step.jobId,
      title: step.result.citations[0].label,
      citation: step.result.citations[0],
      conversationId,
    };
  }
  return {
    kind: "learning_receipt",
    stepJobId: step.jobId,
    title: step.title,
    step,
  };
}

export function reconcileWorkshopArtifact(
  artifact: WorkshopArtifact | null,
  run: AgentRunSnapshot | null,
  proposals: readonly AssistantProposalRecord[],
): WorkshopArtifact | null {
  if (!artifact || !run) return null;

  if (artifact.kind === "proposal") {
    const latest = proposals.find(item => item.id === artifact.proposal.id);
    if (!latest) return null;
    return { ...artifact, proposal: latest };
  }

  if (artifact.kind === "learning_receipt") {
    const step = run.steps.find(item => item.jobId === (artifact.stepJobId ?? artifact.step.jobId));
    if (!step) return null;
    if (artifact.artifactRef) {
      return { ...artifact, step };
    }
    return buildStepWorkshopArtifact(step, proposals, run.conversationId);
  }

  if (artifact.kind === "citation") {
    if (artifact.stepJobId) {
      const step = run.steps.find(item => item.jobId === artifact.stepJobId);
      if (!step) return null;
      const latestCitation = step.result?.citations.find(
        item =>
          item.sourceId === artifact.citation.sourceId &&
          item.sourceVersion === artifact.citation.sourceVersion &&
          item.page === artifact.citation.page && item.paragraph === artifact.citation.paragraph &&
          (artifact.citation.chunkId ? item.chunkId === artifact.citation.chunkId
            : item.label === artifact.citation.label && item.excerpt === artifact.citation.excerpt),
      );
      if (!latestCitation) return null;
      return {
        ...artifact,
        title: latestCitation.label,
        citation: latestCitation,
        conversationId: run.conversationId,
      };
    }
    return {
      ...artifact,
      conversationId: run.conversationId,
    };
  }

  if (artifact.stepJobId) {
    const step = run.steps.find(item => item.jobId === artifact.stepJobId);
    if (!step) return null;
    return buildStepWorkshopArtifact(step, proposals, run.conversationId);
  }

  if (artifact.kind === "sprint_draft") {
    const byId = new Map(proposals.map(item => [item.id, item]));
    return {
      ...artifact,
      proposals: artifact.proposals.flatMap(item => {
        const latest = byId.get(item.id);
        return latest ? [latest] : [];
      }),
    };
  }

  if (artifact.kind === "candidate_cards") {
    const byId = new Map(proposals.map(item => [item.id, item]));
    return {
      ...artifact,
      proposals: artifact.proposals.flatMap(item => {
        const latest = byId.get(item.id);
        return latest ? [latest] : [];
      }),
    };
  }

  return artifact;
}

export function workshopTabTitle(artifact: WorkshopArtifact): string {
  switch (artifact.kind) {
    case "citation":
      return "原文引文";
    case "blind_quiz":
      return "盲测自检";
    case "sprint_draft":
      return "冲刺草案";
    case "candidate_cards":
      return "候选闪卡";
    case "learning_receipt":
      return "步骤详情";
    case "proposal":
      return "待确认建议";
  }
}

export function buildCitationReaderHref(
  citation: Pick<AgentStepCitation, "sourceId" | "sourceVersion" | "page" | "chunkId" | "paragraph">,
  conversationId?: string,
): string {
  return conversationObjectHref(sourceViewerHref(citation.sourceId, citation.sourceVersion, citation), conversationId);
}

const quizDraftSchema = z.object({ answer: z.string().max(4000), saved: z.boolean(),
  submittedAnswer: z.string().max(4000).optional(), cardId: z.uuid().optional(), cardSaved: z.boolean().optional() });
export type BlindQuizDraftEntry = z.infer<typeof quizDraftSchema>;

function blindQuizStorageKey(scopeKey: string): string {
  return `aistudy.opening.blind-quiz.${scopeKey}`;
}

type QuizFeedback = z.infer<typeof blindQuizCheckResponseSchema>["feedback"][number];

export type WorkshopPaneProps = {
  artifact: WorkshopArtifact;
  onClose: () => void;
  onSelectCitation?: (citation: AgentStepCitation) => void;
  onDecideProposal: (
    proposal: AssistantProposalRecord,
    action: "accept" | "reject",
  ) => Promise<AssistantProposalRecord>;
  pendingProposalIds?: ReadonlySet<string>;
  blindQuizScopeKey?: string;
  blindQuizDrafts?: Readonly<Record<string, BlindQuizDraftEntry>>;
  onUpdateBlindQuizDraft?: (draftKey: string, patch: Partial<BlindQuizDraftEntry>) => void;
};

export function WorkshopPane({
  artifact,
  onClose,
  onSelectCitation,
  onDecideProposal,
  pendingProposalIds,
  blindQuizScopeKey,
  blindQuizDrafts,
  onUpdateBlindQuizDraft,
}: WorkshopPaneProps) {
  return (
    <div
      data-super-agent-workshop={artifact.kind}
      className="flex h-full min-h-0 flex-col gap-4 px-1.5 pb-4 text-text"
    >
      <div className="flex items-start justify-between gap-2 border-b border-line/70 pb-3">
        <div className="min-w-0 space-y-1">
          <span className="inline-flex items-center gap-1.5 rounded-pill bg-surface-2 px-2.5 py-0.5 text-cap font-medium text-text-2">
            <ArtifactIcon kind={artifact.kind} />
            <span>{workshopTabTitle(artifact)}</span>
          </span>
          <h2 className="break-words text-ui-lg font-semibold text-text">{artifact.title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起右侧工作台"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-pill px-2.5 text-cap font-medium text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <X size={14} aria-hidden="true" />
          <span>收起</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
        {artifact.kind === "citation" ? (
          <CitationWorkshopBody artifact={artifact} />
        ) : artifact.kind === "blind_quiz" ? (
          <BlindQuizWorkshopBody
            key={blindQuizScopeKey ?? artifact.stepJobId}
            artifact={artifact}
            scopeKey={blindQuizScopeKey}
            drafts={blindQuizDrafts}
            onUpdateDraft={onUpdateBlindQuizDraft}
          />
        ) : artifact.kind === "sprint_draft" ? (
          <SprintDraftWorkshopBody
            artifact={artifact}
            onSelectCitation={onSelectCitation}
            onDecideProposal={onDecideProposal}
            pendingProposalIds={pendingProposalIds}
          />
        ) : artifact.kind === "candidate_cards" ? (
          <CandidateCardsWorkshopBody
            key={artifact.stepJobId}
            artifact={artifact}
            onDecideProposal={onDecideProposal}
            pendingProposalIds={pendingProposalIds}
          />
        ) : artifact.kind === "proposal" ? (
          <SuperAgentProposalCard
            key={`${artifact.proposal.id}:${artifact.proposal.version}`}
            proposal={artifact.proposal}
            onDecide={onDecideProposal}
            headingLevel="h3"
            pending={pendingProposalIds?.has(artifact.proposal.id) ?? false}
          />
        ) : (
          <LearningDetailWorkshopBody artifact={artifact} />
        )}
      </div>
    </div>
  );
}

function ArtifactIcon({ kind }: { kind: WorkshopArtifact["kind"] }) {
  switch (kind) {
    case "citation":
      return <BookOpen size={12} aria-hidden="true" />;
    case "blind_quiz":
      return <ClipboardCheck size={12} aria-hidden="true" />;
    case "sprint_draft":
      return <CalendarClock size={12} aria-hidden="true" />;
    case "candidate_cards":
      return <Layers size={12} aria-hidden="true" />;
    case "proposal":
      return <Sparkles size={12} aria-hidden="true" />;
    case "learning_receipt":
      return <FileText size={12} aria-hidden="true" />;
  }
}

function CitationWorkshopBody({
  artifact,
}: {
  artifact: Extract<WorkshopArtifact, { kind: "citation" }>;
}) {
  const { citation, conversationId } = artifact;
  const readerHref = buildCitationReaderHref(citation, conversationId);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-cap text-text-2">
        <span className="rounded-pill border border-line bg-surface-2 px-2.5 py-0.5 font-medium text-text">
          {citation.label}
        </span>
        {citation.page ? (
          <span className="rounded-pill border border-line bg-bg px-2.5 py-0.5 tabular-nums">
            第 {citation.page} 页{citation.paragraph ? ` · 第 ${citation.paragraph} 段` : ""}
          </span>
        ) : null}
      </div>

      {citation.excerpt ? (
        <blockquote className="rounded-tile border border-line bg-bg/90 p-4 text-read leading-7 text-text">
          {citation.excerpt}
        </blockquote>
      ) : (
        <p className="rounded-tile border border-line bg-bg/80 p-4 text-ui text-text-2">
          该条引用指向原始资料片段，可点击下方按钮在阅读器中定位原文。
        </p>
      )}

      <Link
        href={readerHref}
        data-workshop-citation="true"
        className="keycap-ink inline-flex h-9 items-center gap-1.5 rounded-pill bg-ink px-4 text-meta font-medium text-on-ink hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <BookOpen size={15} aria-hidden="true" />
        <span>{citation.chunkId ? "查看引用段落" : "在资料阅读器中查看原页"}</span>
        <ExternalLink size={13} aria-hidden="true" />
      </Link>
    </div>
  );
}

function BlindQuizWorkshopBody({
  artifact,
  scopeKey,
  drafts,
  onUpdateDraft,
}: {
  artifact: Extract<WorkshopArtifact, { kind: "blind_quiz" }>;
  scopeKey?: string;
  drafts?: Readonly<Record<string, BlindQuizDraftEntry>>;
  onUpdateDraft?: (draftKey: string, patch: Partial<BlindQuizDraftEntry>) => void;
}) {
  const [localDrafts, setLocalDrafts] = useState<Record<string, BlindQuizDraftEntry>>({});
  const latestDrafts = useRef(localDrafts);
  const [feedback, setFeedback] = useState<Record<string, QuizFeedback | null>>({});
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const keyPrefix = scopeKey ?? artifact.stepJobId ?? "blind-quiz";
  const storageKey = scopeKey ? blindQuizStorageKey(scopeKey) : undefined;

  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = z.record(z.string(), quizDraftSchema).safeParse(JSON.parse(raw));
      if (parsed.success) {
        latestDrafts.current = parsed.data;
        setLocalDrafts(parsed.data);
      }
    } catch {
      // Private mode and quota-restricted storage are valid browser states.
    }
  }, [storageKey]);

  const updateDraft = (draftKey: string, patch: Partial<BlindQuizDraftEntry>) => {
    const previous = latestDrafts.current[draftKey] ?? drafts?.[draftKey] ?? { answer: "", saved: false };
    const next = { ...latestDrafts.current, [draftKey]: { ...previous, ...patch } };
    latestDrafts.current = next;
    setLocalDrafts(next);
    onUpdateDraft?.(draftKey, patch);
    if (storageKey && typeof window !== "undefined") {
      try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage is optional */ }
    }
  };

  const submitQuiz = async () => {
    if (checking || !artifact.runId || !artifact.stepJobId) return;
    const submitted = artifact.questions
      .map((question, index) => {
        const draftKey = `${keyPrefix}:${index}`;
        return { draftKey, questionId: question.questionId, answer: latestDrafts.current[draftKey]?.answer ?? drafts?.[draftKey]?.answer ?? "" };
      })
      .filter(item => item.answer.trim().length > 0);
    if (!submitted.length) return;
    setChecking(true);
    setCheckError(null);
    try {
      const checked = await checkBlindQuiz(artifact.runId, { stepJobId: artifact.stepJobId,
        answers: submitted.map(({ questionId, answer }) => ({ questionId, answer })) });
      const byQuestion = new Map(checked.map(item => [item.questionId, item]));
      for (const { draftKey, answer } of submitted) updateDraft(draftKey, { submittedAnswer: answer });
      setFeedback(previous => ({
        ...previous,
        ...Object.fromEntries(submitted.map(({ questionId }) => [questionId, byQuestion.get(questionId) ?? null])),
      }));
    } catch {
      setCheckError("暂时无法核对答案，请重试。");
    } finally {
      setChecking(false);
    }
  };
  const hasAnswer = artifact.questions.some((_, index) => {
    const key = `${keyPrefix}:${index}`;
    return (localDrafts[key]?.answer ?? drafts?.[key]?.answer ?? "").trim();
  });

  return (
    <div className="space-y-4">
      {artifact.summaryText ? (
        <div className="rounded-tile border border-line bg-bg/80 p-3.5 text-ui leading-6 text-text-2">
          <LearningProse text={artifact.summaryText} />
        </div>
      ) : null}
      <p className="text-cap text-text-2">
        盲测自检不提前展示参考答案，先独立作答，再提交并核对。
      </p>

      {artifact.questions.length === 0 ? (
        <p className="rounded-tile border border-line bg-surface p-4 text-ui text-text-2">
          当前还没有可作答的盲测题目。
        </p>
      ) : (
        <ol className="space-y-3">
          {artifact.questions.map((question, index) => {
            const draftKey = `${keyPrefix}:${index}`;
            const entry = localDrafts[draftKey] ?? drafts?.[draftKey] ?? {
              answer: "",
              saved: false,
            };
            const value = entry.answer;
            const saved = entry.saved;
            const result = entry.submittedAnswer === value ? feedback[question.questionId] : undefined;
            return (
              <li
                key={question.questionId}
                className="space-y-3 rounded-tile border border-line bg-surface p-4 shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-cap font-semibold tabular-nums text-accent">
                    第 {index + 1} 题
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {question.conceptKey ? (
                      <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-cap text-text-2">
                        {question.conceptKey}
                      </span>
                    ) : null}
                    {question.difficulty ? (
                      <span className="rounded-pill border border-line px-2 py-0.5 text-cap text-text-2">
                        {question.difficulty}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="text-ui-lg font-medium leading-6 text-text">
                  <LearningProse text={question.prompt} />
                </div>

                {question.choices && question.choices.length > 0 ? (
                  <fieldset disabled={checking} className="space-y-1.5">
                    <legend className="sr-only">第 {index + 1} 题选项</legend>
                    {question.choices.map((choice, choiceIndex) => {
                      const checked = value === choice;
                      return (
                        <label
                          key={`${question.questionId}-${choiceIndex}`}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-ctl border px-3 py-2 text-ui transition-colors ${
                            checked
                              ? "border-accent bg-accent-soft text-text"
                              : "border-line bg-bg/60 text-text-2 hover:border-line-strong hover:text-text"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`blind-quiz-${question.questionId}`}
                            checked={checked}
                            onChange={() =>
                              updateDraft(draftKey, { answer: choice, saved: false })
                            }
                            className="mt-1 accent-accent"
                          />
                          <div className="min-w-0 flex-1">
                            <LearningProse text={choice} />
                          </div>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : (
                  <textarea
                    aria-label={`第 ${index + 1} 题作答`}
                    rows={2}
                    maxLength={4000}
                    disabled={checking}
                    value={value}
                    onChange={event =>
                      updateDraft(draftKey, { answer: event.target.value, saved: false })
                    }
                    placeholder="先写下你的思路或结论…"
                    className="block w-full resize-none rounded-ctl border border-line-strong bg-bg/60 px-3 py-2 text-ui text-text placeholder:text-text-3 focus:border-accent focus:outline-none"
                  />
                )}

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={!value.trim()}
                    onClick={() => updateDraft(draftKey, { saved: true })}
                    className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-strong bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-45"
                  >
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>{saved ? "已暂存本轮作答" : "暂存作答"}</span>
                  </button>
                  {saved ? (
                    <span role="status" className="text-cap font-medium text-accent">
                      已暂存本轮作答
                    </span>
                  ) : null}
                </div>
                {result ? (
                  <div className="space-y-2 rounded-ctl bg-surface-2 p-3 text-ui text-text-2" role="status">
                    <p>{result.correct === null ? "请对照参考答案自检。" : result.correct ? "回答正确。" : value ? "回答有误。" : "未作答。"}</p>
                    {result.correctChoice ? <p>正确选项：{result.correctChoice}</p> : null}
                    <div className="break-words">
                      <LearningProse text={result.answer} />
                    </div>
                    {result.keyPoints?.length ? <ul className="list-disc pl-5">{result.keyPoints.map(point => <li key={point}><LearningProse text={point} /></li>)}</ul> : null}
                    <SaveReviewCard front={question.prompt} back={result.answer} saved={entry.cardSaved} cardId={entry.cardId}
                      onAttempt={cardId => updateDraft(draftKey, { cardId })} onSaved={() => updateDraft(draftKey, { cardSaved: true })} />
                  </div>
                ) : result === null ? <p className="text-ui text-text-2">此题没有可用的参考答案。</p>
                  : entry.submittedAnswer !== undefined && entry.submittedAnswer === value ? <p className="text-ui text-text-2">作答已提交，可再次核对。</p> : null}
              </li>
            );
          })}
        </ol>
      )}
      {artifact.questions.length > 0 ? (
        <button type="button" onClick={() => void submitQuiz()} disabled={!hasAnswer || checking || !artifact.runId || !artifact.stepJobId}
          className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-ink px-4 text-meta font-medium text-on-ink hover:bg-ink/90 disabled:opacity-45">
          <ClipboardCheck size={14} aria-hidden="true" />
          <span>{checking ? "核对中…" : "提交并核对"}</span>
        </button>
      ) : null}
      {checkError ? <p role="alert" className="text-ui text-warn">{checkError}</p> : null}
    </div>
  );
}

function SprintDraftWorkshopBody({
  artifact,
  onSelectCitation,
  onDecideProposal,
  pendingProposalIds,
}: {
  artifact: Extract<WorkshopArtifact, { kind: "sprint_draft" }>;
  onSelectCitation?: (citation: AgentStepCitation) => void;
  onDecideProposal: WorkshopPaneProps["onDecideProposal"];
  pendingProposalIds?: ReadonlySet<string>;
}) {
  return (
    <div className="space-y-4">
      {artifact.headline ? (
        <div className="rounded-tile border border-accent/25 bg-accent-soft p-4">
          <p className="text-cap font-medium text-accent">冲刺焦点</p>
          <p className="mt-1 text-ui-lg font-semibold text-text">{artifact.headline}</p>
        </div>
      ) : null}

      {artifact.summaryText ? (
        <div className="rounded-tile border border-line bg-bg/80 p-4 text-ui leading-7 text-text">
          <LearningProse text={artifact.summaryText} />
        </div>
      ) : null}

      {artifact.citations.length > 0 ? (
        <section aria-label="草案引用来源" className="space-y-2">
          <h3 className="text-cap font-semibold text-text-2">参考来源</h3>
          <div className="flex flex-wrap gap-1.5">
            {artifact.citations.map((citation, index) => (
              <button
                key={`${citation.chunkId ?? citation.sourceId}-${citation.paragraph ?? index}-${index}`}
                type="button"
                onClick={() => onSelectCitation?.(citation)}
                className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2.5 py-1 text-cap text-text-2 hover:border-line-strong hover:text-text"
              >
                <BookOpen size={12} aria-hidden="true" />
                <span>
                  {citation.label}
                  {citation.page ? ` · 第 ${citation.page} 页` : ""}{citation.paragraph ? ` · 第 ${citation.paragraph} 段` : ""}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {artifact.proposals.length > 0 ? (
        <section aria-label="冲刺计划确认" className="space-y-2.5">
          <h3 className="text-cap font-semibold text-text-2">确认应用到学习计划</h3>
          {artifact.proposals.map(proposal => (
            <SuperAgentProposalCard
              key={`${proposal.id}:${proposal.version}`}
              proposal={proposal}
              onDecide={onDecideProposal}
              compact
              pending={pendingProposalIds?.has(proposal.id) ?? false}
            />
          ))}
        </section>
      ) : null}
    </div>
  );
}

type SavedCandidateCardEntry = { cardId?: string; saved?: boolean };

function readCandidateCardStore(storageKey: string | null): Record<string, SavedCandidateCardEntry> {
  if (!storageKey || typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed as Record<string, SavedCandidateCardEntry> : {};
  } catch {
    return {};
  }
}

function CandidateCardsWorkshopBody({
  artifact,
  onDecideProposal,
  pendingProposalIds,
}: {
  artifact: Extract<WorkshopArtifact, { kind: "candidate_cards" }>;
  onDecideProposal: WorkshopPaneProps["onDecideProposal"];
  pendingProposalIds?: ReadonlySet<string>;
}) {
  const storageKey = artifact.stepJobId
    ? `opening:super-agent:candidate-cards:${artifact.runId ?? ""}:${artifact.stepJobId}`
    : null;
  const [savedCards, setSavedCards] = useState<Record<string, SavedCandidateCardEntry>>(() => readCandidateCardStore(storageKey));
  const latestSavedCards = useRef(savedCards);
  latestSavedCards.current = savedCards;
  useEffect(() => {
    const restored = readCandidateCardStore(storageKey);
    latestSavedCards.current = restored;
    setSavedCards(restored);
  }, [storageKey]);

  const updateSavedCard = (cardKey: string, patch: SavedCandidateCardEntry) => {
    const next = { ...latestSavedCards.current, [cardKey]: { ...latestSavedCards.current[cardKey], ...patch } };
    latestSavedCards.current = next;
    setSavedCards(next);
    if (storageKey && typeof window !== "undefined") {
      try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage is optional */ }
    }
  };

  const proposals = artifact.proposals.flatMap(proposal => proposal.tool.name === "propose_card"
    ? [{ ...proposal.tool.arguments, proposal }] : []);
  const previews = artifact.cards?.length ? artifact.cards.map(card => ({ ...card,
    proposal: proposals.find(item => item.front === card.front && item.back === card.back)?.proposal,
  })) : proposals;

  return (
    <div className="space-y-4">
      <div className="rounded-tile border border-line bg-bg/80 p-4 space-y-1.5">
        <p className="text-cap font-medium text-text-2 tabular-nums">
          候选闪卡预览
          {typeof artifact.count === "number" ? ` · 共 ${artifact.count} 张` : ""}
        </p>
        {artifact.summaryText ? (
          <div className="text-ui leading-6 text-text">
            <LearningProse text={artifact.summaryText} />
          </div>
        ) : null}
      </div>

      {previews.length > 0 ? (
        <ul className="space-y-3">
          {previews.map((card, index) => {
            const cardKey = `${index}:${card.front}\0${card.back}`;
            const persisted = savedCards[cardKey];
            return (
            <li key={cardKey} className="space-y-2 rounded-tile border border-line bg-surface p-3.5 shadow-card">
              <div className="text-ui font-medium text-text">
                <LearningProse text={card.front} />
              </div>
              <div className="rounded-ctl bg-surface-2 p-3 text-ui leading-6 text-text">
                <LearningProse text={card.back} />
              </div>
              {card.proposal && card.proposal.status !== "rejected" ? <SuperAgentProposalCard
                proposal={card.proposal}
                onDecide={onDecideProposal}
                compact
                headingLevel="h3"
                pending={pendingProposalIds?.has(card.proposal.id) ?? false}
              /> : <SaveReviewCard
                front={card.front}
                back={card.back}
                cardId={persisted?.cardId}
                saved={persisted?.saved}
                onAttempt={cardId => updateSavedCard(cardKey, { cardId })}
                onSaved={() => updateSavedCard(cardKey, { saved: true })}
              />}
            </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-tile border border-line bg-surface p-4 space-y-2">
          <p className="text-ui text-text-2">当前没有可预览的候选闪卡。</p>
        </div>
      )}
    </div>
  );
}

function SaveReviewCard({ front, back, saved, cardId, onAttempt, onSaved }: {
  front: string; back: string; saved?: boolean; cardId?: string;
  onAttempt?: (cardId: string) => void; onSaved?: () => void;
}) {
  const attempt = useRef(cardId);
  if (cardId && attempt.current !== cardId) attempt.current = cardId;
  const sending = useRef(false);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const save = async () => {
    if (sending.current || saved || status === "saved") return;
    sending.current = true;
    setStatus("saving");
    try {
      attempt.current ??= safeRandomUUID();
      onAttempt?.(attempt.current);
      await saveOpeningCard({ front, back, cardId: attempt.current });
      setStatus("saved");
      onSaved?.();
    } catch {
      setStatus("error");
    } finally {
      sending.current = false;
    }
  };
  const done = saved || status === "saved";
  return <div className="space-y-1">
    <button type="button" onClick={() => void save()} disabled={done || status === "saving"}
      className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-strong bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2 disabled:opacity-50">
      <CheckCircle2 size={13} aria-hidden="true" />
      {done ? "已保存为复习卡" : status === "saving" ? "正在保存…" : "保存为复习卡"}
    </button>
    {status === "error" ? <p role="alert" className="text-cap text-warn">复习卡保存失败，请重试。</p> : null}
  </div>;
}

function LearningDetailWorkshopBody({
  artifact,
}: {
  artifact: Extract<WorkshopArtifact, { kind: "learning_receipt" }>;
}) {
  const { step, artifactRef } = artifact;
  return (
    <div className="space-y-4">
      {step.state === "outcome_unknown" || step.result?.outcomeUnknownNotice ? (
        <div role="status" className="flex items-start gap-2.5 rounded-tile border border-warn/30 bg-warn-soft p-3.5 text-warn">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p className="text-ui leading-6">
            {step.result?.outcomeUnknownNotice ?? "该步骤结果暂待核实，请先查看已保存记录后再决定是否重试。"}
          </p>
        </div>
      ) : null}

      {step.result?.summaryText ? (
        <div className="rounded-tile border border-line bg-bg/80 p-4 text-ui leading-7 text-text">
          <LearningProse text={step.result.summaryText} />
        </div>
      ) : (
        <p className="text-ui text-text-2">当前步骤暂无更多正文内容。</p>
      )}

      {artifactRef?.sourceId ? (
        <Link
          href={buildCitationReaderHref({
            sourceId: artifactRef.sourceId,
            sourceVersion: artifactRef.sourceVersion ?? 0,
            page: artifactRef.page,
          })}
          className="inline-flex h-9 items-center gap-1.5 rounded-pill border border-line-strong bg-surface px-3.5 text-meta font-medium text-text hover:bg-surface-2"
        >
          <BookOpen size={14} aria-hidden="true" />
          <span>打开关联资料</span>
          <ExternalLink size={12} aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  );
}
