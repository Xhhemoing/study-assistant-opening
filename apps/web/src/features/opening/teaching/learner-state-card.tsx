"use client";

import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { countValidLearnerObservations } from "@aistudy/domain";
import { LoadError, ui } from "../design/ui";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { LearnerShadowPanel } from "./learner-shadow-panel";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { openingIntlLocale, useOpeningLocale, type OpeningCopy, type OpeningLocale } from "../opening-copy";
const viewSchema = z.object({ independent: z.number(), retention: z.number(), transfer: z.number(), help: z.number() });
const receiptFactSchema = z.union([
  z.object({ kind: z.enum(["hint", "practice", "independent", "retained"]), at: z.string().datetime() }),
  z.object({ kind: z.enum(["independent_unconfirmed", "retention_unconfirmed"]) }),
]);
const factBadgeSchema = z.object({
  courseId: z.string().uuid(), requirementKey: z.string().min(1), skillLabel: z.string().min(1),
  badge: z.enum(["unverified", "practiced", "independent", "retained"]),
  reminders: z.object({ reviewDue: z.boolean(), materialsUpdated: z.boolean() }),
  receipt: z.array(receiptFactSchema).min(1).max(3),
});
const readSchema = z.object({ stateVersion: z.string(), dataAsOf: z.string().datetime(),
  factBadges: z.array(factBadgeSchema.nullable().catch(null)).catch([]).default([])
    .transform(rows => rows.filter(row => row !== null)),
  features: z.array(z.object({ observationId: z.string(), courseId: z.string().uuid(),
    eligibility: z.object({ verifiedCorrect: z.enum(["yes", "no", "unknown"]), usableForCurrentVersion: z.enum(["yes", "no", "unknown"]) }) })).default([]),
  display: z.object({ scope: z.literal("recorded_requirements"), total: z.number().int().nonnegative(),
    unscopedObservations: z.number().int().nonnegative(),
    counts: z.object({ independent: z.number().int().nonnegative(), hinted: z.number().int().nonnegative(), retest: z.number().int().nonnegative(), insufficient: z.number().int().nonnegative() }) }),
  summary: z.array(z.object({ courseId: z.string().uuid(), requirementKey: z.string().nullable(), skillLabel: z.string(),
    status: z.enum(["unobserved", "observed_independent", "needs_check", "needs_review"]), sampleCount: z.number(), views: viewSchema, gaps: z.array(z.string()) })),
  completeness: z.object({ status: z.enum(["complete", "truncated", "unavailable"]), total: z.number(), returned: z.number(), stale: z.boolean(), gaps: z.array(z.string()) }),
});
type Read = z.infer<typeof readSchema>;

const receiptDateFormatters: Record<OpeningLocale, Intl.DateTimeFormat> = {
  zh: new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }),
  en: new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }),
};

function receiptLine(fact: z.infer<typeof receiptFactSchema>, locale: OpeningLocale, t: OpeningCopy["learnerState"]) {
  if ("at" in fact) return t.receiptDated(receiptDateFormatters[locale].format(new Date(fact.at)), t.receiptVerbs[fact.kind]);
  return fact.kind === "independent_unconfirmed" ? t.receiptIndependentUnconfirmed : t.receiptRetentionUnconfirmed;
}

function RequirementFactBadge({ requirement, locale, copy }: { requirement: z.infer<typeof factBadgeSchema>; locale: OpeningLocale; copy: OpeningCopy }) {
  const [expanded, setExpanded] = useState(false);
  const receiptId = useId();
  const t = copy.learnerState;
  const [symbol, label] = t.badges[requirement.badge];
  const course = `/opening/courses/${requirement.courseId}`;
  return <li className="space-y-2 border-t border-line pt-2">
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 break-words text-sm font-medium">{requirement.skillLabel}</span>
      <button type="button" className={ui.secondary} aria-label={t.badgeAria(requirement.skillLabel, label)}
        aria-expanded={expanded} aria-controls={receiptId} onClick={() => setExpanded(value => !value)}>
        <span aria-hidden="true">{symbol}</span>{" "}{label}
      </button>
      {requirement.reminders.reviewDue ? <span className="text-xs text-text-2">{t.reviewDueReminder}</span> : null}
      {requirement.reminders.materialsUpdated ? <span className="text-xs text-text-2">{t.materialsUpdatedReminder}</span> : null}
    </div>
    <div id={receiptId} hidden={!expanded} className="space-y-2 pb-2 pl-2">
      <ul className="space-y-1 text-sm leading-6 text-text-2">
        {requirement.receipt.map((fact, index) => <li key={`${fact.kind}-${index}`}>{receiptLine(fact, locale, t)}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link className={ui.secondary} href={`${course}?tab=progress#course-learning-records`}>{copy.terms.correctRecord}</Link>
        <Link className={ui.secondary} href={`${course}/study`}>{t.adjustHelp}</Link>
      </div>
    </div>
  </li>;
}

export function LearnerStateCard({ courseId, revision = 0, proactive = false }: { courseId?: string; revision?: number; proactive?: boolean }) {
  const { locale, copy } = useOpeningLocale();
  const t = copy.learnerState;
  const copyRef = useRef(t);
  copyRef.current = t;
  const diagnostics = useDiagnosticsEnabled();
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<Read | null>(null), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError(""); setState(null);
    void fetch(`/api/opening/learner-state${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ""}`, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error(copyRef.current.loadError);
      const result = readSchema.parse(await response.json()); if (!controller.signal.aborted) setState(result);
    }).catch(reason => { if (!controller.signal.aborted) setError(userFacingMessage(reason, copyRef.current.unavailableError)); });
    return () => controller.abort();
  }, [courseId, revision, retry]);
  if (error) return diagnostics ? <LoadError message={error} onRetry={() => setRetry(value => value + 1)} /> : null;
  if (!state) return null;
  const scopedFeatures = courseId ? state.features.filter(row => row.courseId === courseId) : state.features;
  const recordedCount = new Set(scopedFeatures.map(row => row.observationId)).size;
  const validCount = countValidLearnerObservations(scopedFeatures);
  const relevant = courseId ? state.summary.filter(row => row.courseId === courseId) : state.summary;
  const selected = relevant.find(row => row.status === "needs_review") ?? relevant.find(row => row.status === "needs_check") ?? relevant[0];
  const factBadges = state.factBadges.filter(row => !courseId || row.courseId === courseId);
  const studyHref = courseId ? (selected ? `/opening/courses/${selected.courseId}/study` : `/opening/courses/${courseId}/study`) : "/opening/courses";
  const progressMessage = recordedCount === 0 ? t.noAnswersYet : validCount === 0 ? t.noValidEvidence : validCount < 5 ? t.insufficientValidEvidence : null;
  return <section className="space-y-3 rounded-xl border border-line bg-surface p-4" aria-label={proactive ? t.proactiveAria : t.progressTitle}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">{t.progressTitle}</h2><span className="text-xs text-text-2">{selected ? t.statusLabels[selected.status] : t.statusLabels.unobserved}</span></div>
    <div role="group" className="space-y-2" aria-label={t.practiceProgressAria}>
      <p className="text-sm font-medium">{t.recordedSummary(recordedCount, state.display.total)}</p>
      {diagnostics && state.display.total > 0 ? <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{(Object.keys(t.displayLabels) as Array<keyof typeof t.displayLabels>).map(key => <div className="rounded-lg bg-surface-2 p-3" key={key}><dt className="text-xs text-text-2">{t.displayLabels[key]}</dt><dd className="mt-1 font-serif text-2xl tabular-nums text-text">{state.display.counts[key]}</dd></div>)}</dl> : null}
    </div>
    {factBadges.length ? <ul className="space-y-2" aria-label={t.factBadgesAria}>
      {factBadges.map(row => <RequirementFactBadge key={JSON.stringify([row.courseId, row.requirementKey])} requirement={row} locale={locale} copy={copy} />)}
    </ul> : null}
    <p className="text-sm leading-7">{progressMessage ?? (selected ? (selected.status === "needs_review" ? t.adviceNeedsReview(selected.skillLabel) : selected.status === "needs_check" || selected.status === "unobserved" ? t.adviceNeedsCheck(selected.skillLabel) : t.adviceObservedIndependent(selected.skillLabel)) : t.adviceDefault)}</p>
    {proactive ? <Link className={ui.secondary} href={studyHref}>{courseId ? t.startStudyCourse : t.chooseCourseToStudy}</Link> : null}
    <p className="text-xs leading-6 text-text-2">{t.updatedAt(new Date(state.dataAsOf).toLocaleString(openingIntlLocale(locale)))}</p>
    {diagnostics ? <details className="space-y-2 border-t border-line pt-3 text-xs leading-6 text-text-2" aria-label={t.diagnosticsAria}><summary className="cursor-pointer font-medium">{t.diagnosticsSummary}</summary>
      <p className="text-xs leading-6 text-text-2">{t.diagnosticsRules}</p>
      {state.display.unscopedObservations > 0 ? <p className="text-xs leading-6 text-text-2">{t.unscopedNotice(state.display.unscopedObservations)}</p> : null}
    {selected ? <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">{t.viewLabels.map(([key, label]) => <div key={key}><dt className="text-text-2">{label}</dt><dd className="mt-1 font-medium">{selected.views[key] > 0 ? t.viewCount(selected.views[key]) : t.viewEmpty}</dd></div>)}</dl> : null}
    {selected?.gaps.includes("retention_intervening_exposure_not_established") ? <p className="text-xs leading-6 text-text-2">{t.retentionExposureNotice}</p> : null}
    <p className="text-xs leading-6 text-text-2">{t.fourViewsNote}</p>
    {selected && (selected.views.retention > 0 || selected.gaps.some(gap => gap.startsWith("retention_"))) ? <p className="text-xs leading-6 text-text-2">{t.retentionCaveat}</p> : null}
    {state.completeness.stale ? <p>{t.staleSourcesNotice}</p> : null}
    <p>{state.completeness.status === "truncated" ? t.truncatedNotice(state.completeness.returned, state.completeness.total) : t.completeNotice}</p><p className="break-all">{t.stateVersion(state.stateVersion)}</p><p>{t.currentRecommendationNote}</p>
    <LearnerShadowPanel courseId={courseId} revision={revision} />
    </details> : null}
  </section>;
}
