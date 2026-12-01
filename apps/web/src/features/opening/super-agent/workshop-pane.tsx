"use client";
import { useState } from "react";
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
import type {
  AgentRunSnapshot,
  AgentStepArtifactRef,
  AgentStepCitation,
  AgentStepSnapshot,
  AssistantProposalRecord,
  BlindQuizPublicQuestion,
} from "@aistudy/contracts";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { SuperAgentProposalCard } from "./proposal-card";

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
      title: string;
      count?: number;
      summaryText: string;
      proposals: AssistantProposalRecord[];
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
      (step.stepKind === "candidate_cards" && item.tool.name === "propose_card") ||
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
      title: step.title,
      count: step.result?.candidateCardCount,
      summaryText: step.result?.summaryText ?? "",
      proposals: stepProposals,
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
          item.page === artifact.citation.page,
      );
      return {
        ...artifact,
        title: latestCitation?.label ?? artifact.title,
        citation: latestCitation ?? artifact.citation,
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
  citation: Pick<AgentStepCitation, "sourceId" | "sourceVersion" | "page">,
  conversationId?: string,
): string {
  const params = new URLSearchParams({
    tab: "materials",
    source: citation.sourceId,
    version: String(citation.sourceVersion),
  });
  if (citation.page) params.set("page", String(citation.page));
  if (conversationId) params.set("conversation", conversationId);
  return `/opening/library?${params}`;
}

export type BlindQuizDraftEntry = {
  answer: string;
  saved: boolean;
};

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
            第 {citation.page} 页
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
        className="keycap-ink inline-flex h-9 items-center gap-1.5 rounded-pill bg-ink px-4 text-meta font-medium text-on-ink hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <BookOpen size={15} aria-hidden="true" />
        <span>在资料阅读器中查看原页</span>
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
  const keyPrefix = scopeKey ?? artifact.stepJobId ?? "blind-quiz";

  const updateDraft = (draftKey: string, patch: Partial<BlindQuizDraftEntry>) => {
    if (onUpdateDraft) {
      onUpdateDraft(draftKey, patch);
      return;
    }
    setLocalDrafts(current => {
      const previous = current[draftKey] ?? { answer: "", saved: false };
      return { ...current, [draftKey]: { ...previous, ...patch } };
    });
  };

  return (
    <div className="space-y-4">
      {artifact.summaryText ? (
        <p className="rounded-tile border border-line bg-bg/80 p-3.5 text-ui leading-6 text-text-2">
          {artifact.summaryText}
        </p>
      ) : null}
      <p className="text-cap text-text-2">
        盲测自检不提前展示参考答案，先独立作答以检验真实理解；作答仅在本轮页面内暂存，不会自动评分。
      </p>

      {artifact.questions.length === 0 ? (
        <p className="rounded-tile border border-line bg-surface p-4 text-ui text-text-2">
          当前还没有可作答的盲测题目。
        </p>
      ) : (
        <ol className="space-y-3">
          {artifact.questions.map((question, index) => {
            const draftKey = `${keyPrefix}:${index}`;
            const entry = (onUpdateDraft ? drafts?.[draftKey] : localDrafts[draftKey]) ?? {
              answer: "",
              saved: false,
            };
            const value = entry.answer;
            const saved = entry.saved;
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

                <p className="text-ui-lg font-medium leading-6 text-text">{question.prompt}</p>

                {question.choices && question.choices.length > 0 ? (
                  <fieldset className="space-y-1.5">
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
                          <span>{choice}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : (
                  <textarea
                    aria-label={`第 ${index + 1} 题作答`}
                    rows={2}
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
              </li>
            );
          })}
        </ol>
      )}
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
        <div className="rounded-tile border border-line bg-bg/80 p-4">
          <p className="whitespace-pre-wrap break-words text-ui leading-7 text-text">
            {artifact.summaryText}
          </p>
        </div>
      ) : null}

      {artifact.citations.length > 0 ? (
        <section aria-label="草案引用来源" className="space-y-2">
          <h3 className="text-cap font-semibold text-text-2">参考来源</h3>
          <div className="flex flex-wrap gap-1.5">
            {artifact.citations.map((citation, index) => (
              <button
                key={`${citation.sourceId}-${citation.page ?? index}`}
                type="button"
                onClick={() => onSelectCitation?.(citation)}
                className="inline-flex items-center gap-1 rounded-pill border border-line bg-surface px-2.5 py-1 text-cap text-text-2 hover:border-line-strong hover:text-text"
              >
                <BookOpen size={12} aria-hidden="true" />
                <span>
                  {citation.label}
                  {citation.page ? ` · 第 ${citation.page} 页` : ""}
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

function CandidateCardsWorkshopBody({
  artifact,
  onDecideProposal,
  pendingProposalIds,
}: {
  artifact: Extract<WorkshopArtifact, { kind: "candidate_cards" }>;
  onDecideProposal: WorkshopPaneProps["onDecideProposal"];
  pendingProposalIds?: ReadonlySet<string>;
}) {
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const cardProposals = artifact.proposals.filter(item => item.tool.name === "propose_card");

  return (
    <div className="space-y-4">
      <div className="rounded-tile border border-line bg-bg/80 p-4 space-y-1.5">
        <p className="text-cap font-medium text-text-2 tabular-nums">
          候选闪卡预览
          {typeof artifact.count === "number" ? ` · 共 ${artifact.count} 张` : ""}
        </p>
        {artifact.summaryText ? (
          <p className="whitespace-pre-wrap break-words text-ui leading-6 text-text">
            {artifact.summaryText}
          </p>
        ) : null}
      </div>

      {cardProposals.length > 0 ? (
        <ul className="space-y-3">
          {cardProposals.map(proposal => {
            if (proposal.tool.name !== "propose_card") return null;
            const revealed = Boolean(revealedIds[proposal.id]);
            return (
              <li key={`${proposal.id}:${proposal.version}`} className="space-y-2">
                <div className="rounded-tile border border-line bg-surface p-3.5 shadow-card space-y-2">
                  <p className="text-cap font-medium text-text-2">正面提问</p>
                  <p className="text-ui font-medium text-text">{proposal.tool.arguments.front}</p>
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedIds(current => ({ ...current, [proposal.id]: !revealed }))
                    }
                    className="inline-flex h-7 items-center rounded-pill border border-line px-2.5 text-cap font-medium text-text-2 hover:bg-surface-2 hover:text-text"
                  >
                    {revealed ? "隐藏背面" : "翻看背面"}
                  </button>
                  {revealed ? (
                    <div className="rounded-ctl bg-surface-2 p-3 text-ui leading-6 text-text">
                      {proposal.tool.arguments.back}
                    </div>
                  ) : null}
                </div>
                <SuperAgentProposalCard
                  proposal={proposal}
                  onDecide={onDecideProposal}
                  compact
                  headingLevel="h3"
                  pending={pendingProposalIds?.has(proposal.id) ?? false}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-tile border border-line bg-surface p-4 space-y-2">
          <p className="text-ui text-text-2">
            候选闪卡会在确认后加入你的复习卡组，你可以前往建议收件箱统一管理。
          </p>
          <Link
            href="/opening/suggestions"
            className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-strong bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2"
          >
            <span>打开待确认建议</span>
            <ExternalLink size={12} aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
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
        <div className="rounded-tile border border-line bg-bg/80 p-4">
          <p className="whitespace-pre-wrap break-words text-ui leading-7 text-text">
            {step.result.summaryText}
          </p>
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
