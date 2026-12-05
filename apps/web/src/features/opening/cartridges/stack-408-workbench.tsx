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
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { ListPage, PageHeader } from "../v3/shell/page-header";
import {
  Stack408RequestError,
  createStack408Client,
  parseTraceOutputsDraft,
  type Stack408Client,
  type Stack408EvaluationResult,
  type Stack408SanitizedProbe,
  type Stack408Summary,
  type Stack408WorkbenchPayload,
} from "./stack-408-client";
import {
  getStack408Copy,
  localizeStack408Evaluation,
  localizeStack408ManifestTitle,
  localizeStack408MasteryNotice,
  localizeStack408ProbePrompt,
  localizeStack408RequirementLabel,
  localizeStack408SummaryHeadline,
  resolveStack408LoadError,
  resolveStack408SubmitError,
  type Stack408Copy,
  type Stack408LoadError,
  type Stack408ProbeStatus,
  type Stack408SubmitError,
} from "./stack-408-copy";

type TraceDraft = {
  outputsText: string;
  finalTopText: string;
};

type FeasibilityDraft = {
  verdict: "feasible" | "infeasible" | "";
  violationIndexText: string;
};

function probeStatus(evaluation: Stack408EvaluationResult | undefined): Stack408ProbeStatus {
  if (!evaluation) return "unanswered";
  return evaluation.outcome === "correct" ? "passed" : "needs_fix";
}

function statusMeta(status: Stack408ProbeStatus, copy: Stack408Copy): { label: string; className: string } {
  switch (status) {
    case "passed":
      return { label: copy.statusLabels.passed, className: tone.success };
    case "needs_fix":
      return { label: copy.statusLabels.needs_fix, className: tone.warning };
    default:
      return { label: copy.statusLabels.unanswered, className: tone.neutral };
  }
}

export function Stack408Workbench({ client }: { client?: Stack408Client }) {
  const { locale } = useOpeningLocale();
  const copy = useMemo(() => getStack408Copy(locale), [locale]);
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
  const [loadError, setLoadError] = useState<Stack408LoadError | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  const [activeProbeId, setActiveProbeId] = useState<string>("");
  const [traceDrafts, setTraceDrafts] = useState<Record<string, TraceDraft>>({});
  const [feasibilityDrafts, setFeasibilityDrafts] = useState<Record<string, FeasibilityDraft>>({});
  const [evaluationsByProbe, setEvaluationsByProbe] = useState<Record<string, Stack408EvaluationResult>>({});
  const [visibleFeedbackByProbe, setVisibleFeedbackByProbe] = useState<Record<string, Stack408EvaluationResult>>({});
  const [continuityToken, setContinuityToken] = useState<string | undefined>(undefined);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<Stack408SubmitError | null>(null);

  const activeProbeIdRef = useRef(activeProbeId);
  activeProbeIdRef.current = activeProbeId;
  const submitSeqRef = useRef(0);
  const submitAbortRef = useRef<AbortController | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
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
        if (error instanceof Stack408RequestError) {
          setLoadError({
            kind: "request_error",
            status: error.status,
            code: error.code,
            message: error.message,
          });
        } else {
          setLoadError(
            error instanceof Error && error.message
              ? { kind: "message", message: error.message }
              : { kind: "fallback" },
          );
        }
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
    setSubmitError(null);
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
    setSubmitError(null);

    let responsePayload:
      | { outputs: string[]; finalTop: number }
      | { verdict: "feasible" | "infeasible"; firstViolationIndex: number | null };

    if (activeProbe.kind === "trace") {
      const outputs = parseTraceOutputsDraft(currentTraceDraft.outputsText);
      const topRaw = currentTraceDraft.finalTopText.trim();
      if (!topRaw || !/^-?\d+$/.test(topRaw)) {
        setSubmitError({ kind: "invalid_final_top" });
        return;
      }
      const finalTop = Number(topRaw);
      if (!Number.isSafeInteger(finalTop) || finalTop < -1) {
        setSubmitError({ kind: "final_top_min" });
        return;
      }
      responsePayload = { outputs, finalTop };
    } else {
      if (currentFeasibilityDraft.verdict !== "feasible" && currentFeasibilityDraft.verdict !== "infeasible") {
        setSubmitError({ kind: "missing_verdict" });
        return;
      }
      if (currentFeasibilityDraft.verdict === "feasible") {
        responsePayload = { verdict: "feasible", firstViolationIndex: null };
      } else {
        const indexRaw = currentFeasibilityDraft.violationIndexText.trim();
        if (!indexRaw || !/^\d+$/.test(indexRaw)) {
          setSubmitError({ kind: "invalid_violation_index" });
          return;
        }
        const firstViolationIndex = Number(indexRaw);
        const maxIndex = Math.max(0, activeProbe.input.candidatePops.length - 1);
        if (!Number.isSafeInteger(firstViolationIndex) || firstViolationIndex < 0 || firstViolationIndex > maxIndex) {
          setSubmitError({ kind: "violation_index_range", maxIndex });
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
      if (error instanceof Stack408RequestError) {
        setSubmitError({
          kind: "request_error",
          status: error.status,
          code: error.code,
          probeKind: activeProbe.kind,
          message: error.message,
        });
      } else {
        setSubmitError(
          error instanceof Error && error.message
            ? { kind: "message", message: error.message }
            : { kind: "submit_fallback" },
        );
      }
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
            title={copy.workbenchTitle}
            action={
              <Link href={practiceBackHref} direction="back" className={ui.quiet}>
                <ArrowLeft size={14} aria-hidden="true" />
                {copy.backToPracticeSets}
              </Link>
            }
          />
        }
      >
        <ContentBlock width="wide">
          <LoadingRows label={copy.loadingLabel} />
        </ContentBlock>
      </ListPage>
    );
  }

  if (!payload || !summary || !activeProbe || loadError) {
    return (
      <ListPage
        header={
          <PageHeader
            title={copy.workbenchTitle}
            action={
              <Link href={practiceBackHref} direction="back" className={ui.quiet}>
                <ArrowLeft size={14} aria-hidden="true" />
                {copy.backToPracticeSets}
              </Link>
            }
          />
        }
      >
        <ContentBlock width="wide">
          <LoadError
            message={resolveStack408LoadError(locale, loadError)}
            retryLabel={copy.retryLabel}
            onRetry={() => setReloadCount(value => value + 1)}
          />
        </ContentBlock>
      </ListPage>
    );
  }

  const parsedTracePreview = activeProbe.kind === "trace" ? parseTraceOutputsDraft(currentTraceDraft.outputsText) : [];
  const resolvedSubmitError = resolveStack408SubmitError(locale, submitError);
  const localizedManifestTitle = localizeStack408ManifestTitle(locale, payload.manifest);
  const localizedSummaryHeadline = localizeStack408SummaryHeadline(locale, summary);
  const localizedMasteryNotice = localizeStack408MasteryNotice(locale, payload.masteryNotice);
  const checkpointCountText = copy.checkpointCount(summary.completedSteps, summary.totalSteps);
  const activeRequirementLabel = localizeStack408RequirementLabel(
    locale,
    activeProbe.requirementKey,
    activeProbe.requirementLabel,
  );
  const activePrompt = localizeStack408ProbePrompt(locale, activeProbe);
  const activeBadge = statusMeta(probeStatus(currentCheckpointEvaluation), copy);
  const localizedFeedback = currentFeedback
    ? localizeStack408Evaluation(locale, activeProbe.kind, currentFeedback)
    : null;

  return (
    <ListPage
      header={
        <PageHeader
          title={localizedManifestTitle}
          fact={
            <span className="inline-flex items-center gap-2">
              <span className={`${ui.badge} ${tone.neutral}`}>v{payload.manifest.version}</span>
              <span className="tabular-nums">{checkpointCountText}</span>
            </span>
          }
          action={
            <Link href={practiceBackHref} direction="back" className={ui.quiet}>
              <ArrowLeft size={14} aria-hidden="true" />
              {copy.backToPracticeSets}
            </Link>
          }
        />
      }
    >
      <ContentBlock width="wide" className="space-y-5">
        {/* Progress & Practice Overview */}
        <section
          aria-label={copy.progressSectionAria}
          className={`${ui.panel} space-y-3 p-4 sm:p-5`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Layers size={16} aria-hidden="true" className="text-accent" />
              <span className="text-sm font-semibold text-text">{localizedSummaryHeadline}</span>
            </div>
            <span
              className={`${ui.badge} ${summary.completedSteps >= summary.totalSteps ? tone.success : tone.neutral}`}
            >
              {checkpointCountText}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label={copy.progressBarAria}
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
              const reqLabel = localizeStack408RequirementLabel(
                locale,
                probe.requirementKey,
                probe.requirementLabel,
              );
              return (
                <div
                  key={probe.probeId}
                  aria-label={copy.checkpointSegmentAria(idx, reqLabel)}
                  className={`h-2 flex-1 rounded-pill transition-colors duration-(--duration-state) ${segmentTone}`}
                />
              );
            })}
          </div>

          <p className="flex items-start gap-2 rounded-md border border-line bg-bg px-3 py-2 text-xs leading-5 text-text-2">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-text-3" />
            <span>{localizedMasteryNotice}</span>
          </p>
        </section>

        {/* Probe Selector Tabs */}
        <div
          role="tablist"
          aria-label={copy.tabListAria}
          className="grid gap-2 sm:grid-cols-3"
        >
          {payload.probes.map((probe, index) => {
            const selected = probe.probeId === activeProbe.probeId;
            const status = probeStatus(evaluationsByProbe[probe.probeId]);
            const badge = statusMeta(status, copy);
            const reqLabel = localizeStack408RequirementLabel(
              locale,
              probe.requirementKey,
              probe.requirementLabel,
            );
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
                    {copy.probeNumber(index)}
                  </span>
                  <span className={`${ui.badge} ${badge.className}`}>{badge.label}</span>
                </div>
                <div className="text-sm font-semibold text-text">{reqLabel}</div>
                <div className="text-xs text-text-3">
                  {copy.probeKindTabLabels[probe.kind]}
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
                  {copy.probeKindBadgeLabels[activeProbe.kind]}
                </span>
                <span className="font-mono text-xs text-text-3 tabular-nums">
                  {copy.probeNumber(activeProbeIndex)}
                </span>
              </div>
              <h2 className="text-base font-semibold text-text">{activeRequirementLabel}</h2>
            </div>
            <span className={`${ui.badge} ${activeBadge.className}`}>
              {activeBadge.label}
            </span>
          </div>

          <p className="text-sm leading-6 text-text">{activePrompt}</p>

          {/* Structured Problem Input Visualization */}
          {activeProbe.kind === "trace" ? (
            <div className="space-y-3 rounded-card border border-line bg-bg p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-2">
                <span className={`${ui.badge} ${tone.neutral}`}>
                  {copy.traceCapacity(activeProbe.input.capacity)}
                </span>
                <span className={`${ui.badge} ${tone.neutral}`}>
                  {copy.traceInitialTop}
                </span>
                <span className="text-text-3">{copy.traceConvention}</span>
              </div>
              <ol
                aria-label={copy.traceOpsAria}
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
                <div className="text-xs font-medium text-text-2">{copy.pushOrderHeading}</div>
                <ol aria-label={copy.pushOrderAria} className="flex flex-wrap gap-2">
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
                <div className="text-xs font-medium text-text-2">{copy.candidatePopsHeading}</div>
                <ol aria-label={copy.candidatePopsAria} className="flex flex-wrap gap-2">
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
                    {copy.outputsLabel}
                  </label>
                  <input
                    id="stack-trace-outputs"
                    name="outputs"
                    type="text"
                    autoComplete="off"
                    value={currentTraceDraft.outputsText}
                    onChange={event => updateTraceDraft({ outputsText: event.target.value })}
                    placeholder={copy.outputsPlaceholder}
                    className={`${ui.input} font-mono`}
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-text-3">{copy.quickInsertPrefix}</span>
                    {copy.quickTokens.map(item => (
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
                      <span className="text-text-3">{copy.parsedPreviewPrefix(parsedTracePreview.length)}</span>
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
                    {copy.finalTopLabel}
                  </label>
                  <input
                    id="stack-trace-final-top"
                    name="finalTop"
                    type="number"
                    step={1}
                    min={-1}
                    value={currentTraceDraft.finalTopText}
                    onChange={event => updateTraceDraft({ finalTopText: event.target.value })}
                    placeholder={copy.finalTopPlaceholder}
                    className={`${ui.input} font-mono tabular-nums`}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <span id="feasibility-verdict-label" className={ui.label}>
                    {copy.feasibilityVerdictLabel}
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="feasibility-verdict-label"
                    className="grid gap-2.5 sm:grid-cols-2"
                  >
                    {copy.feasibilityOptions.map(option => {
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
                      {copy.violationIndexLabel}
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
                      {copy.violationIndexHint}
                    </p>
                  </div>
                ) : null}
              </div>
            )}

            {resolvedSubmitError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-card border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              >
                <XCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{resolvedSubmitError}</span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className={ui.primary}
              >
                <Send size={14} aria-hidden="true" />
                {submitting ? copy.submittingButton : copy.submitButton}
              </button>
              <button
                type="button"
                onClick={handleResetCurrent}
                className={ui.secondary}
              >
                <RotateCcw size={14} aria-hidden="true" />
                {copy.resetButton}
              </button>
              {currentFeedback && nextProbe ? (
                <button
                  type="button"
                  onClick={() => selectProbe(nextProbe.probeId, { focusTab: true })}
                  className={ui.quiet}
                >
                  {copy.nextProbeButton}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </form>

          {/* Deterministic Diagnostic Result Region */}
          <div role="status" aria-live="polite" className="min-h-1">
            {currentFeedback && localizedFeedback ? (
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
                    {localizedFeedback.heading}
                  </span>
                  {localizedFeedback.misconceptionLabel ? (
                    <span className={`${ui.badge} ${tone.warning}`}>
                      {localizedFeedback.misconceptionLabel}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm leading-6 text-text">{localizedFeedback.feedback}</p>
                {localizedFeedback.misconceptionDescription ? (
                  <p className="text-xs leading-5 text-text-2">
                    {copy.misconceptionNotePrefix}
                    {localizedFeedback.misconceptionDescription}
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
