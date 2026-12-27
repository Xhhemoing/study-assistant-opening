"use client";
import { useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  CornerDownLeft,
  Layers,
  Loader2,
  PanelRightOpen,
  RotateCcw,
  Square,
  XCircle,
} from "lucide-react";
import type {
  AgentRunSnapshot,
  AgentRunStatus,
  AgentStepArtifactRef,
  AgentStepCitation,
  AgentStepKind,
  AgentStepSnapshot,
  AgentStepState,
  AssistantProposalRecord,
} from "@aistudy/contracts";
import { createSuperAgentApi, isAgentRunActive } from "./api";
import { ExplanationReceiptBar } from "../assistant/explanation-habit-controls";
import { LearningProse } from "../assistant/learning-prose";
import { AppActionCards } from "./app-action-cards";
import { SuperAgentProposalCard } from "./proposal-card";
import { buildStepWorkshopArtifact, type WorkshopArtifact } from "./workshop-pane";

export const STEP_KIND_LABELS: Record<AgentStepKind, string> = {
  sprint_draft: "冲刺草案",
  blind_quiz: "盲测自检",
  candidate_cards: "候选闪卡",
  cited_answer: "问题解答",
  system_query: "学习进度查询",
};

export const STEP_STATE_LABELS: Record<AgentStepState, string> = {
  queued: "排队中",
  running: "进行中",
  succeeded: "已完成",
  failed: "未完成",
  cancelled: "已取消",
  outcome_unknown: "待核实",
};

export const RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  queued: "任务排队中",
  running: "正在协同处理",
  completed: "任务已完成",
  partial_failed: "部分步骤未完成",
  failed: "任务未完成",
  cancelled: "任务已取消",
  outcome_unknown: "结果待核实",
};

export type SuperAgentRunStreamProps = {
  run: AgentRunSnapshot;
  proposals: AssistantProposalRecord[];
  unavailable?: boolean;
  steering: boolean;
  cancelling: boolean;
  actionError: string;
  onSteer: (instruction: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onReset: () => void;
  onRestoreQuestion?: () => void;
  restoreQuestionDisabled?: boolean;
  onOpenWorkshop: (artifact: WorkshopArtifact) => void;
  onDecideProposal: (
    proposal: AssistantProposalRecord,
    action: "accept" | "reject",
  ) => Promise<AssistantProposalRecord>;
  pendingProposalIds?: ReadonlySet<string>;
  onExecuteAction?: (runId: string, actionId: string) => Promise<{ message: string; href?: string }>;
};

const TOOL_LABELS: Record<string, string> = {
  list_courses: "课程列表",
  get_course_detail: "课程详情与进度",
  list_learning_goals: "学习目标",
  list_materials: "资料库",
  get_material_detail: "资料片段预览",
  search_material_content: "资料正文检索",
  list_notes: "学习笔记",
  read_note: "笔记全文",
  list_review_cards: "复习卡片",
  get_review_summary: "复习队列摘要",
  get_today_plan: "今日计划",
  get_error_ledger: "薄弱点与错题记录",
  list_memories: "学习记忆",
  get_explanation_profile: "讲解偏好设置",
  list_external_connections: "外部资料连接",
  get_learner_state_summary: "掌握度与考前冲刺",
};

function toolDisplayLabel(name: string): string {
  return TOOL_LABELS[name] ?? "工作区资料";
}

export function SuperAgentRunStream({
  run,
  proposals,
  unavailable = false,
  steering,
  cancelling,
  actionError,
  onSteer,
  onCancel,
  onReset,
  onRestoreQuestion,
  restoreQuestionDisabled = false,
  onOpenWorkshop,
  onDecideProposal,
  pendingProposalIds,
  onExecuteAction,
}: SuperAgentRunStreamProps) {
  const [steerDraft, setSteerDraft] = useState("");
  const [liveTrace, setLiveTrace] = useState<Array<{ phase: string; detail?: string }>>([]);
  const [liveTools, setLiveTools] = useState<string[]>([]);
  const active = isAgentRunActive(run.status) && !unavailable;
  const canRestoreQuestion = !unavailable && (run.status === "failed" || run.status === "partial_failed") &&
    !run.steps.some(step => step.state === "outcome_unknown" || step.result?.outcomeUnknownNotice);

  useEffect(() => {
    setLiveTrace([]);
    setLiveTools([]);
  }, [run.id, run.revision]);

  useEffect(() => {
    if (!active) return;
    const api = createSuperAgentApi();
    if (!api.openRunStream) return;
    return api.openRunStream(run.id, {
      onEvent(type, data) {
        if (type === "thinking" && data && typeof data === "object" && "phase" in data) {
          setLiveTrace(current => [...current, { phase: String(data.phase) }].slice(-16));
        }
        if (type === "tool" && data && typeof data === "object" && "name" in data) {
          const label = toolDisplayLabel(String(data.name));
          setLiveTools(current => (current.includes(label) ? current : [...current, label].slice(-12)));
        }
      },
    });
  }, [active, run.id, run.revision]);

  const executeAction = onExecuteAction ?? (async (runId: string, actionId: string) => {
    const result = await createSuperAgentApi().executeAction(runId, actionId);
    return { message: result.message, href: result.href };
  });
  const completedTrace = run.steps.flatMap(step => step.result?.thinkingTrace ?? []).map(trace => ({ phase: trace.phase, detail: trace.detail }));
  const visibleTrace = liveTrace.length ? liveTrace : completedTrace;

  async function submitSteer(event: FormEvent) {
    event.preventDefault();
    const instruction = steerDraft.trim();
    if (!instruction || steering || cancelling || unavailable) return;
    try {
      await onSteer(instruction);
      setSteerDraft("");
    } catch {
      // Error surfaced via actionError prop; preserve learner's draft for retry.
    }
  }

  function openStepWorkshop(step: AgentStepSnapshot) {
    onOpenWorkshop(buildStepWorkshopArtifact(step, proposals, run.conversationId));
  }

  function openArtifactRef(step: AgentStepSnapshot, ref: AgentStepArtifactRef) {
    if (ref.kind === "citation") {
      const matched = step.result?.citations.find(
        c => c.sourceId === ref.sourceId && c.sourceVersion === ref.sourceVersion && c.chunkId === ref.targetId,
      );
      if (matched) {
        onOpenWorkshop({
          kind: "citation",
          stepJobId: step.jobId,
          title: matched.label,
          citation: matched,
          conversationId: run.conversationId,
        });
        return;
      }
      if (ref.sourceId) {
        onOpenWorkshop({
          kind: "citation",
          stepJobId: step.jobId,
          title: ref.label ?? "参考来源",
          citation: {
            sourceId: ref.sourceId,
            sourceVersion: ref.sourceVersion ?? 0,
            page: ref.page,
            label: ref.label ?? "参考来源",
          },
          conversationId: run.conversationId,
        });
        return;
      }
    }
    if (ref.kind === "proposal" && ref.proposalId) {
      const proposal = proposals.find(item => item.id === ref.proposalId);
      if (proposal) {
        onOpenWorkshop({
          kind: "proposal",
          title: ref.label ?? "待确认建议",
          proposal,
        });
        return;
      }
    }
    if (ref.kind === "blind_quiz" || ref.kind === "sprint_draft" || ref.kind === "candidate_cards") {
      openStepWorkshop(step);
      return;
    }
    onOpenWorkshop({
      kind: "learning_receipt",
      stepJobId: step.jobId,
      title: ref.label ?? step.title,
      step,
      artifactRef: ref,
    });
  }

  function openCitation(step: AgentStepSnapshot, citation: AgentStepCitation) {
    onOpenWorkshop({
      kind: "citation",
      stepJobId: step.jobId,
      title: citation.label,
      citation,
      conversationId: run.conversationId,
    });
  }

  return (
    <section
      aria-label="学习任务进度"
      data-super-agent-run={run.id}
      data-run-status={run.status}
      className="space-y-4"
    >
      {/* Run header & live step progress pills */}
      <div className="space-y-4 rounded-panel border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {unavailable ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 rounded-pill bg-warn-soft px-2.5 py-0.5 text-cap font-medium text-warn"
                >
                  <AlertTriangle size={12} aria-hidden="true" />
                  <span>记录已不可用</span>
                </span>
              ) : (
                <RunStatusBadge status={run.status} />
              )}
              {run.revision > 1 ? (
                <span className="rounded-pill bg-surface-2 px-2.5 py-0.5 text-cap font-medium tabular-nums text-text-2">
                  第 {run.revision} 轮调整
                </span>
              ) : null}
            </div>
            <h2 className="break-words text-title font-semibold text-text">{run.goalSummary}</h2>
            {run.steerInstruction ? (
              <p className="inline-flex max-w-full items-center gap-1.5 rounded-ctl bg-surface-2 px-2.5 py-1 text-cap text-text-2">
                <Compass size={12} aria-hidden="true" className="shrink-0 text-accent" />
                <span className="truncate">已调整方向：{run.steerInstruction}</span>
              </p>
            ) : null}
          </div>

          {!active ? (
            <div className="flex flex-wrap gap-2">
            {canRestoreQuestion && onRestoreQuestion ? (
              <button
                type="button"
                onClick={onRestoreQuestion}
                disabled={restoreQuestionDisabled || steering || cancelling}
                title={restoreQuestionDisabled ? "请先处理输入框中的草稿或附件" : undefined}
                className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2 disabled:opacity-45"
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>用任务摘要再编辑</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-cap font-medium text-text-2 hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>开始新任务</span>
            </button>
            </div>
          ) : null}
        </div>

        {/* Sub-task progress pills */}
        {run.steps.length > 0 ? (
          <ul aria-label="子任务进度" className="flex flex-wrap gap-2">
            {run.steps.map(step => (
              <li key={step.jobId}>
                <button
                  type="button"
                  onClick={() => openStepWorkshop(step)}
                  data-step-kind={step.stepKind}
                  data-step-state={step.state}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-pill border px-3 py-1 text-cap font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${stepPillTone(step.state)}`}
                >
                  <StepStateIcon state={step.state} />
                  <span>{STEP_KIND_LABELS[step.stepKind]}</span>
                  <span className="text-text-2">· {STEP_STATE_LABELS[step.state]}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {(active || visibleTrace.length > 0 || liveTools.length > 0) ? <details open={active} className="rounded-ctl border border-line bg-bg/60 px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-meta font-medium text-text"><span className={active ? "size-2 rounded-full bg-accent motion-safe:animate-pulse" : "size-2 rounded-full bg-text-3"} aria-hidden="true" />思考与执行过程</summary>
          <div className="mt-2 space-y-2 text-cap text-text-2">
            {active && visibleTrace.length === 0 && liveTools.length === 0 ? (
              <p>· 正在阅读上下文与工作区状态…</p>
            ) : null}
            {visibleTrace.map((entry, index) => <p key={`${entry.phase}-${index}`}>· {entry.phase}{entry.detail ? `：${entry.detail}` : ""}</p>)}
            {liveTools.length ? <p>· 已读取 {liveTools.join("、")}</p> : null}
          </div>
        </details> : null}

        {/* Mid-flight steer & cancel bar (hidden when run is unavailable after 404) */}
        {unavailable ? (
          <div
            role="alert"
            data-super-agent-run-unavailable="true"
            className="flex flex-wrap items-center justify-between gap-3 rounded-tile border border-warn/30 bg-warn-soft px-3.5 py-3 text-meta text-warn"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>当前任务记录已不可用，请清除当前视图并重新发起新任务。</span>
            </div>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border border-warn/40 bg-surface px-3 text-cap font-medium text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>清除并开始新任务</span>
            </button>
          </div>
        ) : (
          <form
            onSubmit={event => void submitSteer(event)}
            aria-label="中途调整或取消任务"
            className="flex flex-wrap items-center gap-2 rounded-tile border border-line bg-bg/75 p-2"
          >
            <input
              type="text"
              aria-label="调整任务方向"
              value={steerDraft}
              onChange={event => setSteerDraft(event.target.value)}
              placeholder={
                active
                  ? "随时调整方向，例如：先只做第 3 章、题量减半…"
                  : "继续补充方向，例如：把第 2 题换成计算题…"
              }
              className="min-h-8 min-w-0 flex-1 bg-transparent px-2 text-base text-text placeholder:text-text-3 focus:outline-none sm:text-ui"
            />
            <button
              type="submit"
              disabled={!steerDraft.trim() || steering || cancelling}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-strong bg-surface px-3 text-cap font-medium text-text shadow-card hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:pointer-events-none disabled:opacity-45"
            >
              <CornerDownLeft size={13} aria-hidden="true" />
              <span>{steering ? "调整中…" : "调整方向"}</span>
            </button>
            {active ? (
              <button
                type="button"
                disabled={cancelling || steering}
                onClick={() => void onCancel()}
                className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-danger/40 bg-surface px-3 text-cap font-medium text-danger hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/50 disabled:pointer-events-none disabled:opacity-45"
              >
                <Square size={12} aria-hidden="true" />
                <span>{cancelling ? "取消中…" : "取消任务"}</span>
              </button>
            ) : null}
          </form>
        )}

        {actionError ? (
          <p role="alert" className="rounded-ctl bg-warn-soft px-3 py-2 text-meta text-warn">
            {actionError}
          </p>
        ) : null}
      </div>

      {/* Auto-displayed read-only step result cards */}
      {run.steps.some(step => step.result || step.error || step.state === "outcome_unknown") ? (
        <div className="space-y-3" aria-label="任务产出结果">
          {run.steps.map(step => {
            if (!step.result && !step.error && step.state !== "outcome_unknown") return null;
            const failureMessage = step.error ? stepFailureMessage(step) : null;
            const summaryText = step.result?.summaryText;
            const showSummary = summaryText && (!failureMessage ||
              (summaryText.trim() !== failureMessage && !isGenericFailure(summaryText)));
            const hasWorkshopContent = step.stepKind === "cited_answer"
              ? Boolean(step.result?.citations.length || step.result?.artifactRefs.some(ref => ref.kind === "citation" && ref.sourceId))
              : Boolean(step.result);
            return (
              <article
                key={step.jobId}
                aria-label={step.title}
                className="space-y-3 rounded-tile border border-line bg-surface p-4 shadow-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <StepKindIcon kind={step.stepKind} />
                    <h3 className="truncate text-ui-lg font-semibold text-text">{step.title}</h3>
                    <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-cap text-text-2">
                      {STEP_KIND_LABELS[step.stepKind]}
                    </span>
                  </div>
                  {hasWorkshopContent ? <button
                    type="button"
                    onClick={() => openStepWorkshop(step)}
                    className="inline-flex h-7 items-center gap-1 rounded-pill border border-line bg-bg px-2.5 text-cap font-medium text-text-2 hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                  >
                    <PanelRightOpen size={13} aria-hidden="true" />
                    <span>{workshopActionLabel(step.stepKind)}</span>
                  </button> : null}
                </div>

                {step.state === "outcome_unknown" || step.result?.outcomeUnknownNotice ? (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-ctl border border-warn/30 bg-warn-soft px-3 py-2.5 text-meta text-warn"
                  >
                    <AlertTriangle size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                    <span>
                      {step.result?.outcomeUnknownNotice ??
                        "该步骤结果暂待核实，请先查看已保存记录后再决定是否继续。"}
                    </span>
                  </div>
                ) : null}

                {failureMessage ? (
                  <p role="alert" className="rounded-ctl bg-danger-soft px-3 py-2 text-meta text-danger">
                    {failureMessage}
                  </p>
                ) : null}

                {step.result?.sprintHeadline ? (
                  <p className="rounded-ctl bg-accent-soft px-3 py-2 text-ui font-medium text-text">
                    {step.result.sprintHeadline}
                  </p>
                ) : null}

                {summaryText && showSummary ? (
                  <div className="text-ui leading-7 text-text-2">
                    <LearningProse text={summaryText} />
                    {step.stepKind === "cited_answer" && step.state === "succeeded" ? (
                      <details>
                        <summary className="mt-2 cursor-pointer text-sm text-text-2">讲解偏好</summary>
                        <ExplanationReceiptBar />
                      </details>
                    ) : null}
                  </div>
                ) : null}

                {step.result?.appActions?.length ? <AppActionCards actions={step.result.appActions} onExecute={action => executeAction(run.id, action.id)} /> : null}

                {step.result?.blindQuizQuestions && step.result.blindQuizQuestions.length > 0 ? (
                  <div className="space-y-2 rounded-ctl border border-line bg-bg/75 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-cap font-medium tabular-nums text-text-2">
                        已生成 {step.result.blindQuizQuestions.length} 道盲测自检题（暂不展示答案）
                      </span>
                      <button
                        type="button"
                        onClick={() => openStepWorkshop(step)}
                        className="inline-flex h-7 items-center gap-1 rounded-pill bg-ink px-3 text-cap font-medium text-on-ink hover:bg-ink/90"
                      >
                        <ClipboardCheck size={12} aria-hidden="true" />
                        <span>开始盲测</span>
                      </button>
                    </div>
                    <ol className="list-decimal space-y-1 pl-4 text-meta text-text">
                      {step.result.blindQuizQuestions.slice(0, 3).map(question => (
                        <li key={question.questionId} className="break-words">
                          <LearningProse text={question.prompt} />
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}

                {typeof step.result?.candidateCardCount === "number" &&
                step.result.candidateCardCount > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-bg/75 px-3 py-2.5">
                    <span className="text-meta tabular-nums text-text-2">
                      已整理 {step.result.candidateCardCount} 张候选闪卡，待你确认后入库
                    </span>
                    <button
                      type="button"
                      onClick={() => openStepWorkshop(step)}
                      className="inline-flex h-7 items-center gap-1 rounded-pill border border-line-strong bg-surface px-2.5 text-cap font-medium text-text hover:bg-surface-2"
                    >
                      <Layers size={12} aria-hidden="true" />
                      <span>预览闪卡</span>
                    </button>
                  </div>
                ) : null}

                {/* Clickable citations & artifact refs opening right-hand workshop on demand */}
                {step.result &&
                (step.result.citations.length > 0 || step.result.artifactRefs.length > 0) ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {step.result.citations.map((citation, index) => (
                      <button
                        key={`${citation.chunkId ?? citation.sourceId}-${citation.paragraph ?? index}-${index}`}
                        type="button"
                        onClick={() => openCitation(step, citation)}
                        className="inline-flex h-7 items-center gap-1 rounded-pill border border-line bg-bg px-2.5 text-cap font-medium text-text-2 transition-colors hover:border-accent/50 hover:bg-accent-soft hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                      >
                        <BookOpen size={12} aria-hidden="true" className="text-accent" />
                        <span>
                          {step.result!.citations.length > 1 ? `[${index + 1}] ` : ""}{citation.label}
                          {citation.page ? ` · 第 ${citation.page} 页` : ""}{citation.paragraph ? ` · 第 ${citation.paragraph} 段` : ""}
                        </span>
                      </button>
                    ))}
                    {step.result.artifactRefs
                      .filter(ref => ref.kind !== "citation")
                      .map((ref, index) => (
                        <button
                          key={`${ref.kind}-${ref.targetId}-${index}`}
                          type="button"
                          onClick={() => openArtifactRef(step, ref)}
                          className="inline-flex h-7 items-center gap-1 rounded-pill border border-line bg-surface-2 px-2.5 text-cap font-medium text-text-2 transition-colors hover:border-line-strong hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                        >
                          <PanelRightOpen size={12} aria-hidden="true" />
                          <span>{ref.label ?? artifactRefDefaultLabel(ref.kind)}</span>
                        </button>
                      ))}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}

      {/* Explicit 1-click confirmation proposal cards */}
      {proposals.length > 0 ? (
        <section aria-label="待你确认的学习改动" className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className="text-meta font-semibold text-text">
              待确认建议 · {proposals.filter(item => item.status === "draft").length} 项待决定
            </h3>
          </div>
          <div className="space-y-3">
            {proposals.map(proposal => (
              <SuperAgentProposalCard
                key={`${proposal.id}:${proposal.version}`}
                proposal={proposal}
                onDecide={onDecideProposal}
                pending={pendingProposalIds?.has(proposal.id) ?? false}
                onInspect={item =>
                  onOpenWorkshop({
                    kind: "proposal",
                    title: "待确认建议",
                    proposal: item,
                  })
                }
              />
            ))}
          </div>
        </section>
      ) : null}
    </section>
  );
}

function RunStatusBadge({ status }: { status: AgentRunStatus }) {
  const tone =
    status === "completed"
      ? "bg-accent-soft text-accent"
      : status === "failed" || status === "partial_failed"
        ? "bg-danger-soft text-danger"
        : status === "outcome_unknown"
          ? "bg-warn-soft text-warn"
          : status === "cancelled"
            ? "bg-surface-2 text-text-2"
            : "bg-accent-soft text-accent";

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-0.5 text-cap font-medium ${tone}`}
    >
      {status === "running" ? (
        <Loader2 size={12} aria-hidden="true" className="motion-safe:animate-spin" />
      ) : status === "queued" ? (
        <Clock size={12} aria-hidden="true" />
      ) : status === "completed" ? (
        <CheckCircle2 size={12} aria-hidden="true" />
      ) : status === "outcome_unknown" ? (
        <AlertTriangle size={12} aria-hidden="true" />
      ) : (
        <XCircle size={12} aria-hidden="true" />
      )}
      <span>{RUN_STATUS_LABELS[status]}</span>
    </span>
  );
}

function StepStateIcon({ state }: { state: AgentStepState }) {
  switch (state) {
    case "running":
      return <Loader2 size={12} aria-hidden="true" className="text-accent motion-safe:animate-spin" />;
    case "queued":
      return <Clock size={12} aria-hidden="true" className="text-text-2" />;
    case "succeeded":
      return <CheckCircle2 size={12} aria-hidden="true" className="text-accent" />;
    case "outcome_unknown":
      return <AlertTriangle size={12} aria-hidden="true" className="text-warn" />;
    case "failed":
      return <XCircle size={12} aria-hidden="true" className="text-danger" />;
    case "cancelled":
      return <Square size={11} aria-hidden="true" className="text-text-2" />;
  }
}

function StepKindIcon({ kind }: { kind: AgentStepKind }) {
  switch (kind) {
    case "sprint_draft":
      return <CalendarClock size={16} aria-hidden="true" className="shrink-0 text-accent" />;
    case "blind_quiz":
      return <ClipboardCheck size={16} aria-hidden="true" className="shrink-0 text-accent" />;
    case "candidate_cards":
      return <Layers size={16} aria-hidden="true" className="shrink-0 text-accent" />;
    case "cited_answer":
      return <BookOpen size={16} aria-hidden="true" className="shrink-0 text-accent" />;
    case "system_query":
      return <Compass size={16} aria-hidden="true" className="shrink-0 text-accent" />;
  }
}

function stepPillTone(state: AgentStepState): string {
  switch (state) {
    case "running":
      return "border-accent/40 bg-accent-soft text-text hover:border-accent";
    case "succeeded":
      return "border-line bg-bg text-text hover:border-line-strong";
    case "outcome_unknown":
      return "border-warn/40 bg-warn-soft text-text hover:border-warn";
    case "failed":
      return "border-danger/40 bg-danger-soft text-text hover:border-danger";
    case "cancelled":
    case "queued":
      return "border-line bg-surface-2 text-text hover:border-line-strong";
  }
}

function isGenericFailure(message: string): boolean {
  return /^(?:Step failed\.?|此学习步骤未能完成[。.]?)$/i.test(message.trim());
}

function stepFailureMessage(step: AgentStepSnapshot): string {
  const message = step.error?.message.trim();
  if (message && !isGenericFailure(message)) return message;
  const summary = step.result?.summaryText?.trim();
  if (summary && !isGenericFailure(summary)) return summary;
  return "这一步未能完成，暂未收到具体原因。";
}

function workshopActionLabel(kind: AgentStepKind): string {
  switch (kind) {
    case "sprint_draft":
      return "展开草案";
    case "blind_quiz":
      return "打开盲测";
    case "candidate_cards":
      return "预览闪卡";
    case "cited_answer":
      return "查看引文";
    case "system_query":
      return "查看详情";
  }
}

function artifactRefDefaultLabel(kind: AgentStepArtifactRef["kind"]): string {
  switch (kind) {
    case "sprint_draft":
      return "展开冲刺草案";
    case "blind_quiz":
      return "打开盲测自检";
    case "candidate_cards":
      return "预览候选闪卡";
    case "proposal":
      return "查看建议详情";
    case "learning_receipt":
      return "查看结果详情";
    case "citation":
      return "查看原文引文";
  }
}
