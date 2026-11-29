"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  RotateCcw,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useConversationObjectHref } from "../assistant/conversation-object-context";
import {
  ContentBlock,
  ContentGrid,
  EmptyState,
  LoadError,
  LoadingRows,
  PageHeader,
  tone,
  ui,
} from "../design/ui";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { useOpeningLocale, type OpeningCopy } from "../opening-copy";
import {
  TeachbackConflictError,
  TeachbackHttpError,
  createTeachbackClient,
  type TeachbackClient,
} from "./teachback-client";
import {
  DEFAULT_TEACHBACK_REQUIREMENT_KEY,
  normalizeRequirementKey,
  type TeachbackDiagnosisResponse,
  type TeachbackLaunchResponse,
  type TeachbackVerdict,
} from "./teachback-types";

function createTeachbackClientKey(courseId: string): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `teachback:${courseId}:${suffix}`;
}

type RadioOption = {
  id: string;
  label: string;
  badge?: string;
};

function formatRetryAfter(seconds: number, t: OpeningCopy["teachback"]): string {
  if (seconds <= 0) return t.retryExpired;
  if (seconds < 60) return t.retrySeconds(seconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remSeconds = seconds % 60;
  if (hours > 0) {
    return t.retryHoursMinutes(hours, minutes);
  }
  return remSeconds > 0
    ? t.retryMinutesSeconds(minutes, remSeconds)
    : t.retryMinutes(minutes);
}

function verdictAppearance(verdict: TeachbackVerdict) {
  switch (verdict) {
    case "full_rebuttal_verified":
      return {
        badgeClass: `${ui.badge} ${tone.success}`,
        cardClass: "rounded-card border border-accent/40 bg-accent-soft/45 p-5 space-y-3",
        Icon: CheckCircle2,
      };
    case "symptom_step_trapped":
      return {
        badgeClass: `${ui.badge} ${tone.warning}`,
        cardClass: "rounded-card border border-line bg-warn-soft/50 p-5 space-y-3",
        Icon: AlertTriangle,
      };
    case "right_step_wrong_repair":
      return {
        badgeClass: `${ui.badge} ${tone.warning}`,
        cardClass: "rounded-card border border-line bg-warn-soft/50 p-5 space-y-3",
        Icon: HelpCircle,
      };
    case "missed_flaw":
      return {
        badgeClass: `${ui.badge} ${tone.danger}`,
        cardClass: "rounded-card border border-danger/40 bg-surface p-5 space-y-3",
        Icon: XCircle,
      };
  }
}

function TeachbackRadioGroup({
  headingId,
  options,
  selectedId,
  disabled,
  onSelect,
}: {
  headingId: string;
  options: readonly RadioOption[];
  selectedId: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (disabled || options.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = options[nextIndex];
    if (!target) return;
    onSelect(target.id);
    buttonRefs.current[nextIndex]?.focus();
  }

  return (
    <div role="radiogroup" aria-labelledby={headingId} className="space-y-2.5">
      {options.map((option, index) => {
        const checked = selectedId === option.id;
        const tabIndex = checked || (selectedId === null && index === 0) ? 0 : -1;
        return (
          <button
            key={option.id}
            ref={(node) => {
              buttonRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={tabIndex}
            disabled={disabled}
            onClick={() => onSelect(option.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`flex min-h-11 w-full items-start gap-3 rounded-card border px-4 py-3 text-left text-sm leading-6 transition-[border-color,background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:pointer-events-none disabled:opacity-60 ${
              checked
                ? "border-accent/45 bg-accent-soft text-text shadow-card"
                : "border-line bg-surface text-text hover:border-line-strong hover:bg-surface-2/60"
            }`}
          >
            {option.badge ? (
              <span
                className={`mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-pill text-xs font-semibold tabular-nums ${
                  checked ? "bg-accent text-surface" : "bg-surface-2 text-text-2"
                }`}
              >
                {option.badge}
              </span>
            ) : (
              <span
                aria-hidden="true"
                className={`mt-1.5 inline-flex size-4 shrink-0 items-center justify-center rounded-pill border ${
                  checked ? "border-accent bg-accent" : "border-line-strong bg-surface"
                }`}
              >
                {checked ? <span className="size-1.5 rounded-pill bg-surface" /> : null}
              </span>
            )}
            <span className="min-w-0 flex-1 break-words">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

type ConflictState = {
  message: string;
  retryAfter: number | null;
};

export function TeachbackArenaView({
  courseId,
  requirementKey = null,
  client: injectedClient,
}: {
  courseId: string;
  requirementKey?: string | null;
  client?: TeachbackClient;
}) {
  const { copy } = useOpeningLocale();
  const t = copy.teachback;
  const copyRef = useRef(t);
  copyRef.current = t;
  const objectHref = useConversationObjectHref();
  const client = useMemo(() => injectedClient ?? createTeachbackClient(), [injectedClient]);
  const courseHref = objectHref(`/opening/courses/${encodeURIComponent(courseId)}`);
  const reviewHref = objectHref("/opening/review");

  const [launchData, setLaunchData] = useState<TeachbackLaunchResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [selectedRepairId, setSelectedRepairId] = useState<string | null>(null);
  const [selectedInvariantRuleId, setSelectedInvariantRuleId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [diagnosis, setDiagnosis] = useState<TeachbackDiagnosisResponse | null>(null);
  const submitSessionRef = useRef(0);
  const submitControllerRef = useRef<AbortController | null>(null);
  const pendingClientKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    submitSessionRef.current += 1;
    submitControllerRef.current?.abort();
    submitControllerRef.current = null;
    pendingClientKeyRef.current = null;

    setLoading(true);
    setNotFound(false);
    setLoadError("");
    setConflict(null);
    setRemainingSeconds(null);
    setDiagnosis(null);
    setSubmitting(false);
    setSubmitError("");
    setSelectedStepId(null);
    setSelectedRepairId(null);
    setSelectedInvariantRuleId(null);

    void client
      .launch(courseId, { requirementKey, signal: controller.signal })
      .then((result) => {
        if (!active) return;
        setLaunchData(result);
        const latest = result.latestDiagnosis ?? null;
        if (latest) {
          const sub = latest.result.submission;
          const restoredStepId =
            sub.stepId && result.challenge.steps.some((step) => step.stepId === sub.stepId)
              ? sub.stepId
              : sub.stepIndex !== undefined
                ? (result.challenge.steps[sub.stepIndex]?.stepId ?? null)
                : null;
          const restoredRepairId = result.challenge.repairs.some(
            (repair) => repair.id === sub.selectedRepairId,
          )
            ? sub.selectedRepairId
            : null;
          const restoredRuleId = result.challenge.invariantRules.some(
            (rule) => rule.id === sub.invariantRuleId,
          )
            ? sub.invariantRuleId
            : null;
          setSelectedStepId(restoredStepId);
          setSelectedRepairId(restoredRepairId);
          setSelectedInvariantRuleId(restoredRuleId);
          setDiagnosis({
            result: latest.result,
            feedback: latest.feedback,
            evidence: {
              observationId: latest.observationId,
              assistance: latest.assistance,
              requirementKey:
                normalizeRequirementKey(requirementKey) ?? DEFAULT_TEACHBACK_REQUIREMENT_KEY,
              masteryEstablished: false,
            },
          });
        }
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        if (error instanceof TeachbackConflictError) {
          setLaunchData(null);
          setConflict({ message: error.message, retryAfter: error.retryAfter });
          setRemainingSeconds(error.retryAfter);
          return;
        }
        if (error instanceof TeachbackHttpError && (error.status === 404 || error.status === 400)) {
          setLaunchData(null);
          setNotFound(true);
          return;
        }
        setLaunchData(null);
        setLoadError(userFacingMessage(error, copyRef.current.loadErrorFallback));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      submitSessionRef.current += 1;
      submitControllerRef.current?.abort();
      submitControllerRef.current = null;
      pendingClientKeyRef.current = null;
    };
  }, [client, courseId, requirementKey, reloadToken]);

  useEffect(() => {
    if (conflict === null || remainingSeconds === null || remainingSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((current) => (current !== null && current > 0 ? current - 1 : current));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [conflict, remainingSeconds]);

  const challenge = launchData?.challenge ?? null;
  const canSubmit = Boolean(
    challenge && selectedStepId && selectedRepairId && selectedInvariantRuleId && !submitting,
  );

  function handleSelectStep(id: string) {
    if (id !== selectedStepId) {
      pendingClientKeyRef.current = null;
      setDiagnosis(null);
    }
    setSelectedStepId(id);
    setSubmitError("");
  }

  function handleSelectRepair(id: string) {
    if (id !== selectedRepairId) {
      pendingClientKeyRef.current = null;
      setDiagnosis(null);
    }
    setSelectedRepairId(id);
    setSubmitError("");
  }

  function handleSelectInvariantRule(id: string) {
    if (id !== selectedInvariantRuleId) {
      pendingClientKeyRef.current = null;
      setDiagnosis(null);
    }
    setSelectedInvariantRuleId(id);
    setSubmitError("");
  }

  function resetDiagnosis() {
    submitSessionRef.current += 1;
    submitControllerRef.current?.abort();
    submitControllerRef.current = null;
    pendingClientKeyRef.current = null;
    setSubmitting(false);
    setSelectedStepId(null);
    setSelectedRepairId(null);
    setSelectedInvariantRuleId(null);
    setDiagnosis(null);
    setSubmitError("");
  }

  async function handleSubmit() {
    if (!challenge || !selectedStepId || !selectedRepairId || !selectedInvariantRuleId || submitting) {
      return;
    }
    const session = submitSessionRef.current;
    submitControllerRef.current?.abort();
    const controller = new AbortController();
    submitControllerRef.current = controller;
    if (pendingClientKeyRef.current === null) {
      pendingClientKeyRef.current = createTeachbackClientKey(courseId);
    }
    const clientKey = pendingClientKeyRef.current;
    setSubmitting(true);
    setSubmitError("");
    try {
      const response = await client.submitDiagnosis(
        courseId,
        {
          challengeId: challenge.challengeId,
          stepId: selectedStepId,
          selectedRepairId,
          invariantRuleId: selectedInvariantRuleId,
          requirementKey,
          clientKey,
        },
        { signal: controller.signal },
      );
      if (submitSessionRef.current !== session || controller.signal.aborted) return;
      setDiagnosis(response);
    } catch (error: unknown) {
      if (submitSessionRef.current !== session || controller.signal.aborted) return;
      setDiagnosis(null);
      if (error instanceof TeachbackConflictError) {
        setConflict({ message: error.message, retryAfter: error.retryAfter });
        setRemainingSeconds(error.retryAfter);
        return;
      }
      setSubmitError(userFacingMessage(error, copyRef.current.submitErrorFallback));
    } finally {
      if (submitControllerRef.current === controller) {
        submitControllerRef.current = null;
      }
      if (submitSessionRef.current === session && !controller.signal.aborted) {
        setSubmitting(false);
      }
    }
  }

  const headerTitle = launchData ? t.headerWithCourse(launchData.courseTitle) : copy.terms.explainItBack;
  const headerAction = (
    <Link className={ui.quiet} href={courseHref}>
      <ArrowLeft size={14} aria-hidden="true" />
      {t.backToCourse}
    </Link>
  );

  if (loading) {
    return (
      <section className="flex min-h-full flex-col bg-bg text-text">
        <PageHeader title={copy.terms.explainItBack} action={headerAction} />
        <div className="flex-1">
          <ContentGrid className="px-5 py-5">
            <ContentBlock width="prose">
              <LoadingRows label={t.loadingLabel} />
            </ContentBlock>
          </ContentGrid>
        </div>
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="flex min-h-full flex-col bg-bg text-text">
        <PageHeader title={copy.terms.explainItBack} action={headerAction} />
        <div className="flex-1">
          <ContentGrid className="px-5 py-5">
            <ContentBlock width="prose">
              <EmptyState
                title={t.notFoundTitle}
                description={t.notFoundDescription}
                action={
                  <Link className={ui.primary} href="/opening/courses">
                    <ArrowLeft size={14} aria-hidden="true" />
                    {t.backToCourseList}
                  </Link>
                }
              />
            </ContentBlock>
          </ContentGrid>
        </div>
      </section>
    );
  }

  if (conflict) {
    return (
      <section className="flex min-h-full flex-col bg-bg text-text">
        <PageHeader title={headerTitle} action={headerAction} />
        <div className="flex-1">
          <ContentGrid className="px-5 py-5">
            <ContentBlock width="prose">
              <div className="space-y-4 rounded-card border border-line bg-surface p-6 shadow-card">
                <div role="alert" className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`${ui.badge} ${tone.warning}`}>
                      <Clock size={12} aria-hidden="true" />
                      {t.conflictBadge}
                    </span>
                  </div>
                  <div className="space-y-2">
                    <h2 className="text-base font-semibold text-text">
                      {t.conflictHeading}
                    </h2>
                    <p className="text-sm leading-6 text-text-2">{conflict.message}</p>
                  </div>
                </div>
                {remainingSeconds === null ? (
                  <p className="text-xs leading-6 text-text-3">
                    {t.conflictNoDeadline}
                  </p>
                ) : remainingSeconds > 0 ? (
                  <p className="text-xs leading-6 tabular-nums text-text-3">
                    {formatRetryAfter(remainingSeconds, t)}
                  </p>
                ) : (
                  <p role="status" aria-live="polite" className="text-xs leading-6 text-text-3">
                    {formatRetryAfter(0, t)}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Link className={ui.primary} href={reviewHref}>
                    {t.goToReview}
                  </Link>
                  <button
                    type="button"
                    className={ui.secondary}
                    onClick={() => setReloadToken((value) => value + 1)}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    {t.recheck}
                  </button>
                  <Link className={ui.quiet} href={courseHref}>
                    {t.backToCourse}
                  </Link>
                </div>
              </div>
            </ContentBlock>
          </ContentGrid>
        </div>
      </section>
    );
  }

  if (loadError || !launchData || !challenge) {
    return (
      <section className="flex min-h-full flex-col bg-bg text-text">
        <PageHeader title={copy.terms.explainItBack} action={headerAction} />
        <div className="flex-1">
          <ContentGrid className="px-5 py-5">
            <ContentBlock width="prose">
              <LoadError
                message={loadError || t.unavailableFallback}
                onRetry={() => setReloadToken((value) => value + 1)}
              />
            </ContentBlock>
          </ContentGrid>
        </div>
      </section>
    );
  }

  const verdictStyle = diagnosis ? verdictAppearance(diagnosis.result.verdict) : null;
  const VerdictIcon = verdictStyle?.Icon ?? null;

  return (
    <section className="flex min-h-full flex-col bg-bg text-text">
      <PageHeader title={headerTitle} action={headerAction} />
      <div className="flex-1">
        <ContentGrid className="px-5 py-5">
          <ContentBlock width="prose" className="space-y-6">
            <section
              aria-labelledby="teachback-prompt-heading"
              className={`${ui.panel} space-y-3 p-5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`${ui.badge} ${tone.neutral}`}>
                  <Sparkles size={12} aria-hidden="true" />
                  {t.practiceBadge}
                </span>
                <span className="text-xs text-text-3">{t.coachingDisclaimer}</span>
              </div>
              <h2 id="teachback-prompt-heading" className="text-base font-semibold text-text">
                {t.promptHeading}
              </h2>
              <p className="text-sm leading-7 text-text-2">{challenge.prompt}</p>
            </section>

            <form
              className="space-y-6"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSubmit();
              }}
            >
              <section aria-labelledby="teachback-step-1-heading" className="space-y-3">
                <div className="space-y-1">
                  <h2 id="teachback-step-1-heading" className="text-sm font-semibold text-text">
                    {t.step1Heading}
                  </h2>
                  <p className="text-xs leading-5 text-text-3">
                    {t.step1Hint}
                  </p>
                </div>
                <TeachbackRadioGroup
                  headingId="teachback-step-1-heading"
                  selectedId={selectedStepId}
                  disabled={submitting}
                  onSelect={handleSelectStep}
                  options={challenge.steps.map((step, index) => ({
                    id: step.stepId,
                    badge: String(index + 1),
                    label: step.text,
                  }))}
                />
              </section>

              <section aria-labelledby="teachback-step-2-heading" className="space-y-3">
                <div className="space-y-1">
                  <h2 id="teachback-step-2-heading" className="text-sm font-semibold text-text">
                    {t.step2Heading}
                  </h2>
                  <p className="text-xs leading-5 text-text-3">
                    {t.step2Hint}
                  </p>
                </div>
                <TeachbackRadioGroup
                  headingId="teachback-step-2-heading"
                  selectedId={selectedRepairId}
                  disabled={submitting}
                  onSelect={handleSelectRepair}
                  options={challenge.repairs.map((repair) => ({
                    id: repair.id,
                    label: repair.text,
                  }))}
                />
              </section>

              <section aria-labelledby="teachback-step-3-heading" className="space-y-3">
                <div className="space-y-1">
                  <h2 id="teachback-step-3-heading" className="text-sm font-semibold text-text">
                    {t.step3Heading}
                  </h2>
                  <p className="text-xs leading-5 text-text-3">
                    {t.step3Hint}
                  </p>
                </div>
                <TeachbackRadioGroup
                  headingId="teachback-step-3-heading"
                  selectedId={selectedInvariantRuleId}
                  disabled={submitting}
                  onSelect={handleSelectInvariantRule}
                  options={challenge.invariantRules.map((rule) => ({
                    id: rule.id,
                    label: rule.text,
                  }))}
                />
              </section>

              <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                <button
                  type="submit"
                  className={ui.primary}
                  disabled={!canSubmit}
                >
                  <Send size={14} aria-hidden="true" />
                  {submitting ? t.submitting : t.submitDiagnosis}
                </button>
                {(selectedStepId || selectedRepairId || selectedInvariantRuleId || diagnosis) ? (
                  <button
                    type="button"
                    className={ui.secondary}
                    disabled={submitting}
                    onClick={resetDiagnosis}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    {t.resetDiagnosis}
                  </button>
                ) : null}
              </div>

              {submitError ? (
                <p role="alert" className="text-sm leading-6 text-danger">
                  {submitError}
                </p>
              ) : null}
            </form>

            {diagnosis && verdictStyle && VerdictIcon ? (
              <section
                role="status"
                aria-live="polite"
                data-teachback-verdict={diagnosis.result.verdict}
                data-teachback-assistance={diagnosis.evidence.assistance}
                data-teachback-observation-id={diagnosis.evidence.observationId}
                className={verdictStyle.cardClass}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={verdictStyle.badgeClass}>
                      <VerdictIcon size={13} aria-hidden="true" />
                      {diagnosis.feedback.verdictLabel}
                    </span>
                    <span className={`${ui.badge} ${tone.neutral}`}>
                      {diagnosis.evidence.assistance === "independent"
                        ? t.savedIndependent
                        : t.savedHinted}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={ui.quiet}
                    disabled={submitting}
                    onClick={resetDiagnosis}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    {t.resetDiagnosis}
                  </button>
                </div>
                <p className="text-sm font-medium leading-6 text-text">
                  {diagnosis.feedback.summary}
                </p>
                <p className="text-xs leading-6 text-text-2">{diagnosis.feedback.nextHint}</p>
              </section>
            ) : null}
          </ContentBlock>
        </ContentGrid>
      </div>
    </section>
  );
}
