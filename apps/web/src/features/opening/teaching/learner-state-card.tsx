"use client";

import { TransitionLink as Link } from "../v3/motion/view-transition";
import { useEffect, useId, useState } from "react";
import { z } from "zod";
import { countValidLearnerObservations } from "@aistudy/domain";
import { LoadError, ui } from "../design/ui";
import { useDiagnosticsEnabled } from "../settings/appearance-preferences";
import { LearnerShadowPanel } from "./learner-shadow-panel";
import { userFacingMessage } from "../../../lib/user-facing-error";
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
const labels = { unobserved: "继续练习", observed_independent: "可以尝试新题", needs_check: "继续练习", needs_review: "重点复习" };
const displayLabels = { independent: "独立完成", hinted: "提示后完成", retest: "需要复习", insufficient: "继续练习" };
const badgeLabels = { unverified: ["○", "尚未验证"], practiced: ["◔", "练过"], independent: ["◕", "独立做对"], retained: ["●", "隔后仍会"] };
const receiptLabels = {
  hint: "收到过这项内容的提示。",
  practice: "提交过这项内容的作答。",
  independent: "无提示独立做对了这类题。",
  retained: "隔了一段时间，无提示做对了同类新题。",
};
const receiptDate = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });

function receiptLine(fact: z.infer<typeof receiptFactSchema>) {
  if ("at" in fact) return `${receiptDate.format(new Date(fact.at))}，${receiptLabels[fact.kind]}`;
  return fact.kind === "independent_unconfirmed" ? "还没有确认独立做对的记录。" : "还没有确认隔后仍会的记录。";
}

function RequirementFactBadge({ requirement }: { requirement: z.infer<typeof factBadgeSchema> }) {
  const [expanded, setExpanded] = useState(false);
  const receiptId = useId();
  const [symbol, label] = badgeLabels[requirement.badge];
  const course = `/opening/courses/${requirement.courseId}`;
  return <li className="space-y-2 border-t border-line pt-2">
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 break-words text-sm font-medium">{requirement.skillLabel}</span>
      <button type="button" className={ui.secondary} aria-label={`${requirement.skillLabel}，${label}`}
        aria-expanded={expanded} aria-controls={receiptId} onClick={() => setExpanded(value => !value)}>
        <span aria-hidden="true">{symbol}</span>{" "}{label}
      </button>
      {requirement.reminders.reviewDue ? <span className="text-xs text-text-2">久未复习</span> : null}
      {requirement.reminders.materialsUpdated ? <span className="text-xs text-text-2">资料已更新</span> : null}
    </div>
    <div id={receiptId} hidden={!expanded} className="space-y-2 pb-2 pl-2">
      <ul className="space-y-1 text-sm leading-6 text-text-2">
        {requirement.receipt.map((fact, index) => <li key={`${fact.kind}-${index}`}>{receiptLine(fact)}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link className={ui.secondary} href={`${course}?tab=progress#course-learning-records`}>更正记录</Link>
        <Link className={ui.secondary} href={`${course}/study`}>调整帮助</Link>
      </div>
    </div>
  </li>;
}

export function LearnerStateCard({ courseId, revision = 0, proactive = false }: { courseId?: string; revision?: number; proactive?: boolean }) {
  const diagnostics = useDiagnosticsEnabled();
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<Read | null>(null), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError(""); setState(null);
    void fetch(`/api/opening/learner-state${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ""}`, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("当前学习状态暂时无法读取");
      const result = readSchema.parse(await response.json()); if (!controller.signal.aborted) setState(result);
    }).catch(reason => { if (!controller.signal.aborted) setError(userFacingMessage(reason, "状态不可用")); });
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
  const progressMessage = recordedCount === 0 ? "还没有作答记录。" : validCount === 0 ? "已有作答记录，但暂时没有可用的有效证据。" : validCount < 5 ? "还没有足够的有效记录来给出更具体的建议。" : null;
  return <section className="space-y-3 rounded-xl border border-line bg-surface p-4" aria-label={proactive ? "开始前的学习建议" : "学习进展"}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold">学习进展</h2><span className="text-xs text-text-2">{selected ? labels[selected.status] : "继续练习"}</span></div>
    <div role="group" className="space-y-2" aria-label="练习进展">
      <p className="text-sm font-medium">已记录 {recordedCount} 次作答{state.display.total > 0 ? ` · 练习了 ${state.display.total} 项内容` : ""}</p>
      {diagnostics && state.display.total > 0 ? <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{(Object.keys(displayLabels) as Array<keyof typeof displayLabels>).map(key => <div className="rounded-lg bg-surface-2 p-3" key={key}><dt className="text-xs text-text-2">{displayLabels[key]}</dt><dd className="mt-1 font-serif text-2xl tabular-nums text-text">{state.display.counts[key]}</dd></div>)}</dl> : null}
    </div>
    {factBadges.length ? <ul className="space-y-2" aria-label="各项学习记录">
      {factBadges.map(row => <RequirementFactBadge key={JSON.stringify([row.courseId, row.requirementKey])} requirement={row} />)}
    </ul> : null}
    <p className="text-sm leading-7">{progressMessage ?? (selected ? `${selected.skillLabel}：${selected.status === "needs_review" ? "先复习出错的步骤，再试一道新题。" : selected.status === "needs_check" || selected.status === "unobserved" ? "再做一道题，看看哪些步骤还需要帮助。" : "试试不同情境的新题，之后再回来复习。"}` : "做一道新题，看看接下来该练什么。")}</p>
    {proactive ? <Link className={ui.secondary} href={studyHref}>{courseId ? "开始学习" : "选择课程开始学习"}</Link> : null}
    <p className="text-xs leading-6 text-text-2">更新于 {new Date(state.dataAsOf).toLocaleString("zh-CN")}</p>
    {diagnostics ? <details className="space-y-2 border-t border-line pt-3 text-xs leading-6 text-text-2" aria-label="学习证据诊断"><summary className="cursor-pointer font-medium">开发者诊断</summary>
      <p className="text-xs leading-6 text-text-2">每项按最近作答的有效证据归入一类；数学提示 1–3 级均按使用提示记录。已查看本题解法、复核有误或真实复测到期时显示待复测，不表示已自动新增任务。这不是全课程单元覆盖率或掌握率。</p>
      {state.display.unscopedObservations > 0 ? <p className="text-xs leading-6 text-text-2">另有 {state.display.unscopedObservations} 条记录缺少稳定的学习要求关联，未并入计数。</p> : null}
    {selected ? <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">{([["independent", "独立表现"], ["retention", "保持"], ["transfer", "迁移"], ["help", "帮助后表现"]] as const).map(([key, label]) => <div key={key}><dt className="text-text-2">{label}</dt><dd className="mt-1 font-medium">{selected.views[key] > 0 ? `${selected.views[key]} 条可查看记录` : "尚无可用证据"}</dd></div>)}</dl> : null}
    {selected?.gaps.includes("retention_intervening_exposure_not_established") ? <p className="text-xs leading-6 text-text-2">这是延迟检查表现的视角；期间复习与站外帮助尚未完整核实，不表示未复习保持。</p> : null}
    <p className="text-xs leading-6 text-text-2">四个视角可以来自同一次作答；未观察不表示能力差。这里没有总掌握百分比。</p>
    {selected && (selected.views.retention > 0 || selected.gaps.some(gap => gap.startsWith("retention_"))) ? <p className="text-xs leading-6 text-text-2">保持视角记录延迟后的表现。期间复习和帮助尚未完整确认时，不能把它解释成“未经复习仍然保持”；系统内的曝光记录不能覆盖站外复习，未确认的范围仍保持未知。</p> : null}
    {state.completeness.stale ? <p>部分来源已更新，请重新核对相关记录。</p> : null}
    <p>{state.completeness.status === "truncated" ? `详情返回 ${state.completeness.returned}/${state.completeness.total} 条；摘要按完整历史生成。` : "本次按可访问的真实学习记录生成。"}</p><p className="break-all">状态版本：{state.stateVersion}</p><p>当前建议按本次数据计算，不代表历史推荐的原因。</p>
    <LearnerShadowPanel courseId={courseId} revision={revision} />
    </details> : null}
  </section>;
}
