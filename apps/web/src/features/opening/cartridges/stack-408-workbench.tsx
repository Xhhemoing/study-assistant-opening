"use client";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Cpu,
  Info,
  Layers,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ObjectConversationContext, useConversationObjectHref } from "../assistant/conversation-object-context";
import { ContentBlock, LoadError, LoadingRows, tone, ui } from "../design/ui";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ListPage, PageHeader } from "../v3/shell/page-header";
import {
  createStack408Client,
  parseTraceOutputsDraft,
  type Stack408Client,
  type Stack408EvaluationResult,
  type Stack408SanitizedProbe,
  type Stack408Summary,
  type Stack408WorkbenchPayload,
} from "./stack-408-client";

const TRACE_QUICK_TOKENS = [
  { token: "UNDERFLOW", label: "UNDERFLOW（下溢）" },
  { token: "OVERFLOW", label: "OVERFLOW（上溢）" },
  { token: "UNINITIALIZED", label: "UNINITIALIZED（未初始化）" },
] as const;

type TraceDraft = {
  outputsText: string;
  finalTopText: string;
};

type FeasibilityDraft = {
  verdict: "feasible" | "infeasible" | "";
  violationIndexText: string;
};

type ProbeStatus = "unanswered" | "passed" | "needs_fix";

function probeStatus(evaluation: Stack408EvaluationResult | undefined): ProbeStatus {
  if (!evaluation) return "unanswered";
  return evaluation.outcome === "correct" ? "passed" : "needs_fix";
}

function statusMeta(status: ProbeStatus): { label: string; className: string } {
  switch (status) {
    case "passed":
      return { label: "已通过", className: tone.success };
    case "needs_fix":
      return { label: "待修正", className: tone.warning };
    default:
      return { label: "未作答", className: tone.neutral };
  }
}

export function Stack408Workbench({ client }: { client?: Stack408Client }) {
  const api = useMemo(() => client ?? createStack408Client(), [client]);
  const conversationId = useContext(ObjectConversationContext);
  const objectHref = useConversationObjectHref();
  const practiceBackHref = useMemo(() => {
    const base = objectHref("/opening/courses/cartridges");
    if (!conversationId || base.includes("conversation=")) return base;
    return `/opening/courses/cartridges?conversation=${encodeURIComponent(conversationId)}`;
  }, [conversationId, objectHref]);

  const [payload, setPayload] = useState<Stack408WorkbenchPayload | null>(null);
  const [summary, setSummary] = useState<Stack408Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  const [activeProbeId, setActiveProbeId] = useState<string>("");
  const [traceDrafts, setTraceDrafts] = useState<Record<string, TraceDraft>>({});
  const [feasibilityDrafts, setFeasibilityDrafts] = useState<Record<string, FeasibilityDraft>>({});
  const [evaluationsByProbe, setEvaluationsByProbe] = useState<Record<string, Stack408EvaluationResult>>({});
  const [visibleFeedbackByProbe, setVisibleFeedbackByProbe] = useState<Record<string, Stack408EvaluationResult>>({});
  const [continuityToken, setContinuityToken] = useState<string | undefined>(undefined);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const activeProbeIdRef = useRef(activeProbeId);
  activeProbeIdRef.current = activeProbeId;
  const submitSeqRef = useRef(0);
  const submitAbortRef = useRef<AbortController | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void api.load(controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setPayload(data);
        setSummary(data.summary);
        setActiveProbeId(prev => (data.probes.some(probe => probe.probeId === prev) ? prev : data.probes[0]?.probeId ?? ""));
        setLoading(false);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setLoadError(error instanceof Error ? error.message : "暂时无法加载 408 栈工作台，请稍后重试。");
        setLoading(false);
      });
    return () => {
      controller.abort();
      submitAbortRef.current?.abort();
    };
  }, [api, reloadCount]);

  const activeProbe: Stack408SanitizedProbe | null = useMemo(() => {
    if (!payload) return null;
    return payload.probes.find(probe => probe.probeId === activeProbeId) ?? payload.probes[0] ?? null;
  }, [payload, activeProbeId]);

  const cancelInFlightSubmit = useCallback(() => {
    submitSeqRef.current += 1;
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    setSubmitting(false);
    setSubmitError("");
  }, []);

  const selectProbe = useCallback((probeId: string, options?: { focusTab?: boolean }) => {
    if (probeId !== activeProbeIdRef.current) {
      cancelInFlightSubmit();
      setActiveProbeId(probeId);
    }
    if (options?.focusTab) {
      tabRefs.current[probeId]?.focus();
    }
  }, [cancelInFlightSubmit]);

  const currentTraceDraft: TraceDraft = activeProbe
    ? (traceDrafts[activeProbe.probeId] ?? { outputsText: "", finalTopText: "" })
    : { outputsText: "", finalTopText: "" };

  const currentFeasibilityDraft: FeasibilityDraft = activeProbe
    ? (feasibilityDrafts[activeProbe.probeId] ?? { verdict: "", violationIndexText: "" })
    : { verdict: "", violationIndexText: "" };

  const activeProbeIndex = useMemo(() => {
    if (!payload || !activeProbe) return 0;
    const idx = payload.probes.findIndex(probe => probe.probeId === activeProbe.probeId);
    return idx >= 0 ? idx : 0;
  }, [payload, activeProbe]);

  const currentCheckpointEvaluation = activeProbe ? evaluationsByProbe[activeProbe.probeId] : undefined;
  const currentFeedback = activeProbe ? visibleFeedbackByProbe[activeProbe.probeId] : undefined;

  const clearCurrentVisibleFeedback = useCallback((probeId: string) => {
    setVisibleFeedbackByProbe(prev => {
      if (!(probeId in prev)) return prev;
      const next = { ...prev };
      delete next[probeId];
      return next;
    });
  }, []);

  const handleTabKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (!payload || payload.probes.length === 0) return;
    const total = payload.probes.length;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % total;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + total) % total;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = payload.probes[nextIndex];
    if (!target) return;
    selectProbe(target.probeId, { focusTab: true });
  }, [payload, selectProbe]);

  const updateTraceDraft = (patch: Partial<TraceDraft>) => {
    if (!activeProbe) return;
    cancelInFlightSubmit();
    clearCurrentVisibleFeedback(activeProbe.probeId);
    setTraceDrafts(prev => ({
      ...prev,
      [activeProbe.probeId]: {
        ...(prev[activeProbe.probeId] ?? { outputsText: "", finalTopText: "" }),
        ...patch,
      },
    }));
  };

  const appendTraceToken = (token: string) => {
    const existing = parseTraceOutputsDraft(currentTraceDraft.outputsText);
    const next = [...existing, token].join(", ");
    updateTraceDraft({ outputsText: next });
  };

  const updateFeasibilityDraft = (patch: Partial<FeasibilityDraft>) => {
    if (!activeProbe) return;
    cancelInFlightSubmit();
    clearCurrentVisibleFeedback(activeProbe.probeId);
    setFeasibilityDrafts(prev => ({
      ...prev,
      [activeProbe.probeId]: {
        ...(prev[activeProbe.probeId] ?? { verdict: "", violationIndexText: "" }),
        ...patch,
      },
    }));
  };

  const handleResetCurrent = () => {
    if (!activeProbe) return;
    cancelInFlightSubmit();
    const probeId = activeProbe.probeId;
    if (activeProbe.kind === "trace") {
      setTraceDrafts(prev => ({ ...prev, [probeId]: { outputsText: "", finalTopText: "" } }));
    } else {
      setFeasibilityDrafts(prev => ({ ...prev, [probeId]: { verdict: "", violationIndexText: "" } }));
    }
    clearCurrentVisibleFeedback(probeId);
  };

  const nextProbe = useMemo(() => {
    if (!payload || !activeProbe) return null;
    const probes = payload.probes;
    if (probes.length <= 1) return null;
    const currentIndex = probes.findIndex(item => item.probeId === activeProbe.probeId);
    const ordered = [...probes.slice(currentIndex + 1), ...probes.slice(0, currentIndex)];
    return ordered.find(item => evaluationsByProbe[item.probeId]?.outcome !== "correct") ?? ordered[0] ?? null;
  }, [payload, activeProbe, evaluationsByProbe]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeProbe || submitting) return;
    setSubmitError("");

    let responsePayload:
      | { outputs: string[]; finalTop: number }
      | { verdict: "feasible" | "infeasible"; firstViolationIndex: number | null };

    if (activeProbe.kind === "trace") {
      const outputs = parseTraceOutputsDraft(currentTraceDraft.outputsText);
      const topRaw = currentTraceDraft.finalTopText.trim();
      if (!topRaw || !/^-?\d+$/.test(topRaw)) {
        setSubmitError("请填写合法的整数最终栈顶指针（finalTop，例如 -1、0、1）。");
        return;
      }
      const finalTop = Number(topRaw);
      if (!Number.isSafeInteger(finalTop) || finalTop < -1) {
        setSubmitError("最终栈顶指针 finalTop 必须为不小于 -1 的整数。");
        return;
      }
      responsePayload = { outputs, finalTop };
    } else {
      if (currentFeasibilityDraft.verdict !== "feasible" && currentFeasibilityDraft.verdict !== "infeasible") {
        setSubmitError("请先选择候选出栈序列是否可行。");
        return;
      }
      if (currentFeasibilityDraft.verdict === "feasible") {
        responsePayload = { verdict: "feasible", firstViolationIndex: null };
      } else {
        const indexRaw = currentFeasibilityDraft.violationIndexText.trim();
        if (!indexRaw || !/^\d+$/.test(indexRaw)) {
          setSubmitError("选择「不可行」时，请填写 0 开始的非负整数首个冲突下标。");
          return;
        }
        const firstViolationIndex = Number(indexRaw);
        const maxIndex = Math.max(0, activeProbe.input.candidatePops.length - 1);
        if (!Number.isSafeInteger(firstViolationIndex) || firstViolationIndex < 0 || firstViolationIndex > maxIndex) {
          setSubmitError(`首个冲突下标需在 0 到 ${maxIndex} 之间。`);
          return;
        }
        responsePayload = { verdict: "infeasible", firstViolationIndex };
      }
    }

    const probeId = activeProbe.probeId;
    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;
    const seq = submitSeqRef.current + 1;
    submitSeqRef.current = seq;
    setSubmitting(true);

    try {
      const result = await api.evaluate(
        {
          probeId,
          response: responsePayload,
          ...(continuityToken ? { continuityState: continuityToken } : {}),
        },
        controller.signal,
      );
      if (controller.signal.aborted || submitSeqRef.current !== seq || activeProbeIdRef.current !== probeId) {
        return;
      }
      setEvaluationsByProbe(prev => ({ ...prev, [probeId]: result.evaluation }));
      setVisibleFeedbackByProbe(prev => ({ ...prev, [probeId]: result.evaluation }));
      setSummary(result.summary);
      setContinuityToken(result.continuityState);
    } catch (error) {
      if (controller.signal.aborted || submitSeqRef.current !== seq || activeProbeIdRef.current !== probeId) {
        return;
      }
      setSubmitError(error instanceof Error ? error.message : "提交判定失败，请重试。");
    } finally {
      if (submitSeqRef.current === seq) {
        submitAbortRef.current = null;
        setSubmitting(false);
      }
    }
  };

  if (loading) {
    return (
      <ListPage
        header={
          <PageHeader
            title="408 栈探针工作台"
            action={
              <Link href={practiceBackHref} direction="back" className={ui.quiet}>
                <ArrowLeft size={14} aria-hidden="true" />
                返回专项练习
              </Link>
            }
          />
        }
      >
        <ContentBlock width="wide">
          <LoadingRows label="正在加载 408 栈探针工作台…" />
        </ContentBlock>
      </ListPage>
    );
  }

  if (!payload || !summary || !activeProbe || loadError) {
    return (
      <ListPage
        header={
          <PageHeader
            title="408 栈探针工作台"
            action={
              <Link href={practiceBackHref} direction="back" className={ui.quiet}>
                <ArrowLeft size={14} aria-hidden="true" />
                返回专项练习
              </Link>
            }
          />
        }
      >
        <ContentBlock width="wide">
          <LoadError
            message={loadError || "未能加载 408 栈探针数据，请重试。"}
            onRetry={() => setReloadCount(value => value + 1)}
          />
        </ContentBlock>
      </ListPage>
    );
  }

  const parsedTracePreview = activeProbe.kind === "trace" ? parseTraceOutputsDraft(currentTraceDraft.outputsText) : [];

  return (
    <ListPage
      header={
        <PageHeader
          title={payload.manifest.title}
          fact={
            <span className="inline-flex items-center gap-2">
              <span className={`${ui.badge} ${tone.neutral}`}>v{payload.manifest.version}</span>
              <span className="tabular-nums">
                已完成 {summary.completedSteps}/{summary.totalSteps} 个检查点
              </span>
            </span>
          }
          action={
            <Link href={practiceBackHref} direction="back" className={ui.quiet}>
              <ArrowLeft size={14} aria-hidden="true" />
              返回专项练习
            </Link>
          }
        />
      }
    >
      <ContentBlock width="wide" className="space-y-5">
        {/* Progress & Practice Overview */}
        <section
          aria-label="练习检查点进度"
          className={`${ui.panel} space-y-3 p-4 sm:p-5`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Layers size={16} aria-hidden="true" className="text-accent" />
              <span className="text-sm font-semibold text-text">{summary.headline}</span>
            </div>
            <span
              className={`${ui.badge} ${summary.completedSteps >= summary.totalSteps ? tone.success : tone.neutral}`}
            >
              已完成 {summary.completedSteps}/{summary.totalSteps} 个检查点
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="408 栈检查点完成进度"
            aria-valuemin={0}
            aria-valuemax={summary.totalSteps}
            aria-valuenow={summary.completedSteps}
            className="flex gap-1.5"
          >
            {payload.probes.map((probe, idx) => {
              const status = probeStatus(evaluationsByProbe[probe.probeId]);
              const segmentTone = status === "passed"
                ? "bg-accent"
                : status === "needs_fix"
                  ? "bg-warn"
                  : "bg-surface-2";
              return (
                <div
                  key={probe.probeId}
                  aria-label={`检查点 ${idx + 1}：${probe.requirementLabel}`}
                  className={`h-2 flex-1 rounded-pill transition-colors duration-(--duration-state) ${segmentTone}`}
                />
              );
            })}
          </div>

          <p className="flex items-start gap-2 rounded-md border border-line bg-bg px-3 py-2 text-xs leading-5 text-text-2">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-text-3" />
            <span>{payload.masteryNotice}</span>
          </p>
        </section>

        {/* Probe Selector Tabs */}
        <div
          role="tablist"
          aria-label="408 栈探针切换"
          className="grid gap-2 sm:grid-cols-3"
        >
          {payload.probes.map((probe, index) => {
            const selected = probe.probeId === activeProbe.probeId;
            const status = probeStatus(evaluationsByProbe[probe.probeId]);
            const badge = statusMeta(status);
            return (
              <button
                key={probe.probeId}
                ref={node => { tabRefs.current[probe.probeId] = node; }}
                id={`probe-tab-${probe.probeId}`}
                type="button"
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                aria-controls={`probe-panel-${probe.probeId}`}
                onClick={() => selectProbe(probe.probeId)}
                onKeyDown={event => handleTabKeyDown(event, index)}
                className={`flex flex-col gap-2 rounded-card border p-3.5 text-left transition-[color,background-color,border-color,box-shadow] duration-(--duration-micro) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg ${
                  selected
                    ? "border-accent bg-surface shadow-card"
                    : "border-line bg-surface-2/60 text-text-2 hover:border-line-strong hover:bg-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-text-3 tabular-nums">
                    探针 {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className={`${ui.badge} ${badge.className}`}>{badge.label}</span>
                </div>
                <div className="text-sm font-semibold text-text">{probe.requirementLabel}</div>
                <div className="text-xs text-text-3">
                  {probe.kind === "trace" ? "顺序栈状态追踪" : "出栈序列可行性判定"}
                </div>
              </button>
            );
          })}
        </div>

        {/* Probe Workbench Panels (all tabpanels remain mounted for valid aria-controls targets) */}
        {payload.probes.map((probe) => {
          const isSelected = probe.probeId === activeProbe.probeId;
          const tabId = `probe-tab-${probe.probeId}`;
          const panelId = `probe-panel-${probe.probeId}`;
          if (!isSelected) {
            return (
              <div
                key={probe.probeId}
                id={panelId}
                role="tabpanel"
                aria-labelledby={tabId}
                hidden
              />
            );
          }
          return (
            <div
              key={probe.probeId}
              id={panelId}
              role="tabpanel"
              aria-labelledby={tabId}
              className={`${ui.panel} space-y-5 p-5 sm:p-6`}
            >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`${ui.badge} ${tone.neutral}`}>
                  <Cpu size={12} aria-hidden="true" />
                  {activeProbe.kind === "trace" ? "状态追踪探针" : "可行性判定探针"}
                </span>
                <span className="font-mono text-xs text-text-3 tabular-nums">
                  探针 {String(activeProbeIndex + 1).padStart(2, "0")}
                </span>
              </div>
              <h2 className="text-base font-semibold text-text">{activeProbe.requirementLabel}</h2>
            </div>
            <span className={`${ui.badge} ${statusMeta(probeStatus(currentCheckpointEvaluation)).className}`}>
              {statusMeta(probeStatus(currentCheckpointEvaluation)).label}
            </span>
          </div>

          <p className="text-sm leading-6 text-text">{activeProbe.prompt}</p>

          {/* Structured Problem Input Visualization */}
          {activeProbe.kind === "trace" ? (
            <div className="space-y-3 rounded-card border border-line bg-bg p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-2">
                <span className={`${ui.badge} ${tone.neutral}`}>
                  容量 capacity = {activeProbe.input.capacity}
                </span>
                <span className={`${ui.badge} ${tone.neutral}`}>
                  初始 top = -1
                </span>
                <span className="text-text-3">入栈 data[++top] = x · 出栈 x = data[top--]</span>
              </div>
              <ol
                aria-label="栈操作序列"
                className="flex flex-wrap gap-2"
              >
                {activeProbe.input.ops.map((step, idx) => (
                  <li
                    key={`${idx}-${step.op}-${step.op === "push" ? step.value : "pop"}`}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums ${
                      step.op === "push"
                        ? "border-line-strong bg-surface text-text"
                        : "border-accent/30 bg-accent-soft text-accent"
                    }`}
                  >
                    <span className="text-text-3">{idx + 1}.</span>
                    <span>{step.op === "push" ? `push(${step.value})` : "pop()"}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="grid gap-3 rounded-card border border-line bg-bg p-4 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="text-xs font-medium text-text-2">入栈顺序（pushOrder）</div>
                <ol aria-label="入栈顺序" className="flex flex-wrap gap-2">
                  {activeProbe.input.pushOrder.map((value, idx) => (
                    <li
                      key={`push-${idx}-${value}`}
                      className="flex min-w-10 flex-col items-center rounded-md border border-line-strong bg-surface px-2.5 py-1.5 font-mono tabular-nums"
                    >
                      <span className="text-[11px] text-text-3">#{idx}</span>
                      <span className="text-sm font-semibold text-text">{value}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="space-y-2">
                <div className="text-xs font-medium text-text-2">候选出栈序列（candidatePops，下标从 0 开始）</div>
                <ol aria-label="候选出栈序列" className="flex flex-wrap gap-2">
                  {activeProbe.input.candidatePops.map((value, idx) => (
                    <li
                      key={`pop-${idx}-${value}`}
                      className="flex min-w-10 flex-col items-center rounded-md border border-accent/30 bg-accent-soft px-2.5 py-1.5 font-mono tabular-nums"
                    >
                      <span className="text-[11px] text-text-2">idx {idx}</span>
                      <span className="text-sm font-semibold text-accent">{value}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}

          {/* Learner Response Form */}
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {activeProbe.kind === "trace" ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <label htmlFor="stack-trace-outputs" className={ui.label}>
                    输出序列（按逗号或空格分隔）
                  </label>
                  <input
                    id="stack-trace-outputs"
                    name="outputs"
                    type="text"
                    autoComplete="off"
                    value={currentTraceDraft.outputsText}
                    onChange={event => updateTraceDraft({ outputsText: event.target.value })}
                    placeholder="按顺序输入，用逗号分隔"
                    className={`${ui.input} font-mono`}
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-text-3">快捷插入：</span>
                    {TRACE_QUICK_TOKENS.map(item => (
                      <button
                        key={item.token}
                        type="button"
                        onClick={() => appendTraceToken(item.token)}
                        className="inline-flex min-h-7 items-center rounded-pill border border-line-strong bg-surface-2 px-2.5 text-xs font-medium text-text-2 transition-colors duration-(--duration-micro) hover:border-accent hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        + {item.label}
                      </button>
                    ))}
                  </div>
                  {parsedTracePreview.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-2">
                      <span className="text-text-3">已解析 {parsedTracePreview.length} 项：</span>
                      {parsedTracePreview.map((token, idx) => (
                        <span
                          key={`${idx}-${token}`}
                          className="rounded-sm border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-text"
                        >
                          {token}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="max-w-xs space-y-2">
                  <label htmlFor="stack-trace-final-top" className={ui.label}>
                    最终栈顶指针（finalTop）
                  </label>
                  <input
                    id="stack-trace-final-top"
                    name="finalTop"
                    type="number"
                    step={1}
                    min={-1}
                    value={currentTraceDraft.finalTopText}
                    onChange={event => updateTraceDraft({ finalTopText: event.target.value })}
                    placeholder="空栈填 -1"
                    className={`${ui.input} font-mono tabular-nums`}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <span id="feasibility-verdict-label" className={ui.label}>
                    可行性结论
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="feasibility-verdict-label"
                    className="grid gap-2.5 sm:grid-cols-2"
                  >
                    {(
                      [
                        {
                          value: "feasible",
                          title: "可行 (feasible)",
                          hint: "存在合法的入栈/出栈交替操作生成该序列",
                        },
                        {
                          value: "infeasible",
                          title: "不可行 (infeasible)",
                          hint: "序列违背后进先出约束，需标出首个冲突下标",
                        },
                      ] as const
                    ).map(option => {
                      const checked = currentFeasibilityDraft.verdict === option.value;
                      return (
                        <label
                          key={option.value}
                          className={`flex cursor-pointer items-start gap-3 rounded-card border p-3.5 transition-colors duration-(--duration-micro) ${
                            checked
                              ? "border-accent bg-accent-soft/60 text-text"
                              : "border-line-strong bg-surface text-text-2 hover:bg-surface-2/60"
                          }`}
                        >
                          <input
                            type="radio"
                            name="feasibility-verdict"
                            value={option.value}
                            checked={checked}
                            onChange={() =>
                              updateFeasibilityDraft({
                                verdict: option.value,
                                ...(option.value === "feasible" ? { violationIndexText: "" } : {}),
                              })
                            }
                            className="mt-0.5 size-4 accent-accent"
                          />
                          <span className="space-y-0.5">
                            <span className="block text-sm font-medium text-text">{option.title}</span>
                            <span className="block text-xs text-text-2">{option.hint}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {currentFeasibilityDraft.verdict === "infeasible" ? (
                  <div className="max-w-xs space-y-2">
                    <label htmlFor="stack-feasibility-violation-index" className={ui.label}>
                      首个冲突下标（0-based）
                    </label>
                    <input
                      id="stack-feasibility-violation-index"
                      name="firstViolationIndex"
                      type="number"
                      step={1}
                      min={0}
                      max={Math.max(0, activeProbe.input.candidatePops.length - 1)}
                      value={currentFeasibilityDraft.violationIndexText}
                      onChange={event => updateFeasibilityDraft({ violationIndexText: event.target.value })}
                      placeholder={`0 ~ ${Math.max(0, activeProbe.input.candidatePops.length - 1)}`}
                      className={`${ui.input} font-mono tabular-nums`}
                    />
                    <p className="text-xs text-text-3">
                      0 表示候选序列中的第 1 个出栈元素（idx 0）。
                    </p>
                  </div>
                ) : null}
              </div>
            )}

            {submitError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-card border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              >
                <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{submitError}</span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className={ui.primary}
              >
                <Send size={14} aria-hidden="true" />
                {submitting ? "正在判定…" : "提交判定"}
              </button>
              <button
                type="button"
                onClick={handleResetCurrent}
                className={ui.secondary}
              >
                <RotateCcw size={14} aria-hidden="true" />
                重置本题
              </button>
              {currentFeedback && nextProbe ? (
                <button
                  type="button"
                  onClick={() => selectProbe(nextProbe.probeId, { focusTab: true })}
                  className={ui.quiet}
                >
                  下一探针
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </form>

          {/* Deterministic Diagnostic Result Region */}
          <div role="status" aria-live="polite" className="min-h-1">
            {currentFeedback ? (
              <div
                className={`space-y-2.5 rounded-card border p-4 ${
                  currentFeedback.outcome === "correct"
                    ? "border-accent/35 bg-accent-soft/50"
                    : currentFeedback.diagnosis === "misconception"
                      ? "border-warn/35 bg-warn-soft/65"
                      : "border-danger/35 bg-danger-soft/65"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {currentFeedback.outcome === "correct" ? (
                    <CheckCircle2 size={18} aria-hidden="true" className="text-accent" />
                  ) : currentFeedback.diagnosis === "misconception" ? (
                    <AlertTriangle size={18} aria-hidden="true" className="text-warn" />
                  ) : (
                    <XCircle size={18} aria-hidden="true" className="text-danger" />
                  )}
                  <span className="text-sm font-semibold text-text">
                    {currentFeedback.outcome === "correct"
                      ? "判定通过"
                      : currentFeedback.diagnosis === "misconception"
                        ? "识别到典型误区"
                        : "结果待修正"}
                  </span>
                  {currentFeedback.misconceptionLabel ? (
                    <span className={`${ui.badge} ${tone.warning}`}>
                      {currentFeedback.misconceptionLabel}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm leading-6 text-text">{currentFeedback.feedback}</p>
                {currentFeedback.misconceptionDescription ? (
                  <p className="text-xs leading-5 text-text-2">
                    误区说明：{currentFeedback.misconceptionDescription}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
            </div>
          );
        })}
      </ContentBlock>
    </ListPage>
  );
}
