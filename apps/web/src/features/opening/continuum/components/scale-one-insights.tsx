"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Clock,
  FileText,
  Filter,
  Flame,
  FolderOpen,
  Headphones,
  RotateCcw,
  Sparkles,
  Target,
  Video,
} from "lucide-react";
import { TransitionLink } from "../../v3/motion/view-transition";
import { fetchAnalyticsInsights, type FetchLike } from "../client";
import type {
  CircadianBucket,
  OpeningAnalyticsInsightsResponse,
  RootCauseBucket,
} from "../insights-types";
import type { ContinuumScale, ContinuumWorkspaceCourseCard } from "../types";

export type ScaleOneInsightsProps = {
  courses: ContinuumWorkspaceCourseCard[];
  fetcher?: FetchLike;
  onSelectCourse?: (courseId: string, scale: ContinuumScale, nodeId?: string | null) => void;
};

type SelectedCauseCell = {
  groupKey: string;
  groupLabel: string;
  bucket: RootCauseBucket;
};

const CAUSE_META: ReadonlyArray<{ key: RootCauseBucket; label: string; shortLabel: string }> = [
  { key: "concept_boundary", label: "概念边界混淆", shortLabel: "概念边界" },
  { key: "premise_omission", label: "前提条件遗漏", shortLabel: "前提遗漏" },
  { key: "algebraic_slip", label: "推导计算笔误", shortLabel: "推导笔误" },
  { key: "representation_gap", label: "表征转换断层", shortLabel: "表征断层" },
];

const CIRCADIAN_META: Record<CircadianBucket, { label: string; span: string }> = {
  morning: { label: "上午", span: "06:00–12:00" },
  afternoon: { label: "下午", span: "12:00–18:00" },
  evening: { label: "晚间", span: "18:00–23:00" },
  late_night: { label: "深夜", span: "23:00–06:00" },
};

const MEDIA_TRACK_META: Record<
  "document" | "video" | "audio",
  { label: string; icon: "document" | "video" | "audio" }
> = {
  document: { label: "文档讲义", icon: "document" },
  video: { label: "网课视频", icon: "video" },
  audio: { label: "课堂录音", icon: "audio" },
};

const BOTTLENECK_LABELS: Record<"parse" | "link" | "mastery", string> = {
  parse: "卡点：尚有原材待解析",
  link: "卡点：解析后尚未关联练习",
  mastery: "卡点：已练习但尚未独立掌握",
};

const FLOW_LEVEL_CELL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-vellum-recess border-vellum-hairline-faint text-vellum-ink-3",
  1: "bg-vellum-pine-wash border-vellum-pine/20 text-vellum-pine",
  2: "bg-vellum-pine/30 border-vellum-pine/35 text-vellum-ink-1",
  3: "bg-vellum-pine/60 border-vellum-pine/55 text-vellum-paper",
  4: "bg-vellum-pine border-vellum-pine text-vellum-paper",
};

function detectLocalTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return resolved && resolved.trim().length > 0 ? resolved : "UTC";
  } catch {
    return "UTC";
  }
}

function formatDateLabel(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildCurvePath(
  points: ReadonlyArray<{ offsetHours: number; value: number }>,
  left: number,
  top: number,
  width: number,
  height: number,
): string {
  if (points.length === 0) return "";
  return points
    .map((pt, index) => {
      const x = left + (Math.max(0, Math.min(48, pt.offsetHours)) / 48) * width;
      const y = top + (1 - Math.max(0, Math.min(1, pt.value))) * height;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function buildAreaPath(
  points: ReadonlyArray<{ offsetHours: number; value: number }>,
  left: number,
  top: number,
  width: number,
  height: number,
): string {
  if (points.length === 0) return "";
  const line = buildCurvePath(points, left, top, width, height);
  const lastX = left + (Math.max(0, Math.min(48, points[points.length - 1]!.offsetHours)) / 48) * width;
  const firstX = left + (Math.max(0, Math.min(48, points[0]!.offsetHours)) / 48) * width;
  const bottomY = top + height;
  return `${line} L${lastX.toFixed(1)},${bottomY.toFixed(1)} L${firstX.toFixed(1)},${bottomY.toFixed(1)} Z`;
}

function TrackIcon({ kind }: { kind: "document" | "video" | "audio" }) {
  switch (kind) {
    case "document":
      return <FileText className="size-4 text-vellum-pine" aria-hidden="true" />;
    case "video":
      return <Video className="size-4 text-vellum-pine" aria-hidden="true" />;
    case "audio":
      return <Headphones className="size-4 text-vellum-pine" aria-hidden="true" />;
  }
}

function rootCauseCellClass(count: number, selected: boolean): string {
  if (selected) {
    return "border-vellum-pine bg-vellum-pine text-vellum-paper shadow-xs";
  }
  if (count <= 0) {
    return "border-vellum-hairline-faint bg-vellum-paper text-vellum-ink-4";
  }
  if (count === 1) {
    return "border-vellum-ochre/30 bg-vellum-ochre-wash text-vellum-ochre hover:border-vellum-ochre";
  }
  if (count <= 3) {
    return "border-vellum-ochre/50 bg-vellum-ochre-wash text-vellum-ochre font-semibold hover:border-vellum-ochre";
  }
  return "border-vellum-crimson/40 bg-vellum-crimson-wash text-vellum-crimson font-semibold hover:border-vellum-crimson";
}

function WarmEmptyNotice({
  title,
  description,
  progressText,
  ctaHref,
  ctaLabel,
}: {
  title: string;
  description: string;
  progressText: string;
  ctaHref?: string;
  ctaLabel?: string;
}) {
  return (
    <div className="mt-4 rounded-xl border border-dashed border-vellum-hairline-strong bg-vellum-recess/45 px-4 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-vellum-ink-1">{title}</p>
        <span className="rounded-full border border-vellum-hairline bg-vellum-paper px-2.5 py-0.5 text-[11px] tabular-nums text-vellum-ink-2">
          {progressText}
        </span>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-vellum-ink-2">{description}</p>
      {ctaHref && ctaLabel ? (
        <TransitionLink
          href={ctaHref}
          className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-vellum-pine hover:underline"
        >
          {ctaLabel}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </TransitionLink>
      ) : null}
    </div>
  );
}

export function ScaleOneInsights({
  courses,
  fetcher = fetch,
  onSelectCourse,
}: ScaleOneInsightsProps) {
  const [selectedCourseId, setSelectedCourseId] = useState<string>("");
  const [data, setData] = useState<OpeningAnalyticsInsightsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCauseCell, setSelectedCauseCell] = useState<SelectedCauseCell | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const patternBaseId = useId().replace(/:/g, "");
  const timeZone = useMemo(() => detectLocalTimeZone(), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSelectedCauseCell(null);

    fetchAnalyticsInsights(
      {
        courseId: selectedCourseId || undefined,
        tz: timeZone,
      },
      fetcher,
      controller.signal,
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setData(res);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "暂时无法读取学情简报，请稍后重试。");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [fetcher, reloadTick, selectedCourseId, timeZone]);

  const handleRetry = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  const expandedCauseDetail = useMemo(() => {
    if (!selectedCauseCell || !data) return null;
    const row = data.rootCauseMatrix.rows.find((r) => r.groupKey === selectedCauseCell.groupKey);
    if (!row) return null;
    const sample = row.topSamples[selectedCauseCell.bucket] ?? null;
    const count = row.counts[selectedCauseCell.bucket];
    const meta = CAUSE_META.find((c) => c.key === selectedCauseCell.bucket);
    return {
      groupLabel: row.label,
      bucketLabel: meta?.label ?? selectedCauseCell.bucket,
      count,
      sample,
    };
  }, [data, selectedCauseCell]);

  if (loading && !data) {
    return (
      <section aria-label="学情洞察" data-wave2-insights-slot="true" className="space-y-5">
        <div className="h-24 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/70" />
        <div className="h-44 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/55" />
        <div className="h-44 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/45" />
      </section>
    );
  }

  if (error) {
    return (
      <section
        aria-label="学情洞察"
        data-wave2-insights-slot="true"
        className="rounded-2xl border border-vellum-hairline bg-vellum-float p-6"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-vellum-ochre" aria-hidden="true" />
          <div>
            <h2 className="font-serif text-lg font-semibold text-vellum-ink-1">
              暂时无法加载学情简报
            </h2>
            <p className="mt-1.5 text-sm text-vellum-ink-2">{error}</p>
            <button
              type="button"
              onClick={handleRetry}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              重新加载
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!data) return null;

  const { dualLedger, decayHorizon48h, rootCauseMatrix, effectiveFlow, digestionFunnel } = data;
  const meanLinePath = buildCurvePath(
    decayHorizon48h.curvePoints.map((p) => ({
      offsetHours: p.offsetHours,
      value: p.meanRetrievability,
    })),
    44,
    16,
    532,
    132,
  );
  const meanAreaPath = buildAreaPath(
    decayHorizon48h.curvePoints.map((p) => ({
      offsetHours: p.offsetHours,
      value: p.meanRetrievability,
    })),
    44,
    16,
    532,
    132,
  );
  const p25LinePath = buildCurvePath(
    decayHorizon48h.curvePoints.map((p) => ({
      offsetHours: p.offsetHours,
      value: p.p25Retrievability,
    })),
    44,
    16,
    532,
    132,
  );
  const thresholdY = 16 + (1 - 0.85) * 132;
  const ochreStripePatternId = `ochre-stripe-${patternBaseId}`;

  return (
    <section
      aria-label="学情洞察简报"
      data-wave2-insights-slot="true"
      className="space-y-6"
    >
      {/* Editorial Briefing Header + Course Scope Filter */}
      <header className="rounded-2xl border border-vellum-hairline bg-vellum-float p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-vellum-pine-wash px-2.5 py-1 text-xs font-medium text-vellum-pine">
              <Sparkles className="size-3.5" aria-hidden="true" />
              暖纸学情简报 · 仅展示真实练习记录
            </div>
            <h1 className="mt-2.5 font-serif text-xl font-semibold text-vellum-ink-1">
              五维学习透视
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-vellum-ink-2">
              区分独立稳固与受助完成，提前看见遗忘边界、错因分布、专注节律与资料消化卡点。时区：{data.scope.timeZone} · 更新于{" "}
              {formatDateLabel(data.generatedAt)}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Filter className="size-3.5 text-vellum-ink-3" aria-hidden="true" />
            <label htmlFor="insights-course-filter" className="sr-only">
              按课程筛选洞察
            </label>
            <select
              id="insights-course-filter"
              aria-label="按课程筛选洞察"
              value={selectedCourseId}
              onChange={(event) => setSelectedCourseId(event.target.value)}
              className="rounded-lg border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-xs font-medium text-vellum-ink-1 focus-visible:border-vellum-pine focus-visible:outline-none"
            >
              <option value="">全部课程</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          </div>
        </div>
        {loading ? (
          <p className="mt-2 text-xs text-vellum-ink-3">正在更新所选范围的真实记录…</p>
        ) : null}
      </header>

      {/* 1. Dual Ledger: 独立 vs 受助水分条 */}
      <article
        aria-label="独立与受助掌握对照"
        data-insight-card="dual-ledger"
        className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Target className="size-4 text-vellum-pine" aria-hidden="true" />
              <h2 className="font-serif text-base font-semibold text-vellum-ink-1">
                1. 独立 vs 受助水分条
              </h2>
            </div>
            <p className="mt-1 text-xs text-vellum-ink-2">
              把“自己闭卷做对”与“借助提示通过”分开记录，清晰识别需要去水分重测的概念。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedCourseId && onSelectCourse ? (
              <button
                type="button"
                onClick={() => onSelectCourse(selectedCourseId, 4, null)}
                className="rounded-lg border border-vellum-hairline bg-vellum-float px-3 py-1.5 text-xs font-medium text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
              >
                去课程精练
              </button>
            ) : null}
            <TransitionLink
              href="/opening/review"
              className="inline-flex items-center gap-1 rounded-lg bg-vellum-pine-wash px-3 py-1.5 text-xs font-medium text-vellum-pine transition hover:bg-vellum-hover"
            >
              去水分重测
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </TransitionLink>
          </div>
        </div>

        {dualLedger.status === "insufficient_data" ? (
          <WarmEmptyNotice
            title="积累更多闭卷作答后呈现掌握水分分布"
            description={`当前已收录 ${dualLedger.totalHeadObservations} 条有效练习记录，还需 ${Math.max(
              0,
              dualLedger.minRequiredObservations - dualLedger.totalHeadObservations,
            )} 条（至少 ${dualLedger.minRequiredObservations} 条）即可拆分独立稳固与受助完成比例。`}
            progressText={`${dualLedger.totalHeadObservations} / ${dualLedger.minRequiredObservations} 条记录`}
            ctaHref="/opening/review"
            ctaLabel="前往练习积累首组记录"
          />
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-vellum-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 rounded-xs bg-vellum-jade" aria-hidden="true" />
                独立稳固
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2.5 rounded-xs border border-vellum-ochre/40 vellum-stripe-ochre"
                  aria-hidden="true"
                />
                受助水分
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2.5 rounded-xs border border-vellum-hairline bg-vellum-recess"
                  aria-hidden="true"
                />
                薄弱或待巩固
              </span>
              <span className="ml-auto tabular-nums text-vellum-ink-3">
                共 {dualLedger.totalHeadObservations} 条有效练习
              </span>
            </div>

            <div className="space-y-3">
              {dualLedger.rows.map((row, rowIndex) => {
                const indW = Math.max(0, Math.min(100, row.independentPct));
                const assistedW = Math.max(0, Math.min(100 - indW, row.assistedWaterPct));
                const weakW = Math.max(0, 100 - indW - assistedW);
                return (
                  <div
                    key={row.groupKey}
                    className="rounded-xl border border-vellum-hairline-faint bg-vellum-float/70 px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="font-medium text-vellum-ink-1">{row.label}</span>
                      <span className="tabular-nums text-vellum-ink-2">
                        独立 {row.independentPct}%（{row.independentEstablishedCount}）· 受助{" "}
                        {row.assistedWaterPct}%（{row.assistedPassCount}）· 待巩固 {row.weakPct}%（
                        {row.unestablishedOrFailCount}）
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 100 8"
                      preserveAspectRatio="none"
                      role="img"
                      aria-label={`${row.label}：独立 ${row.independentPct}%，受助 ${row.assistedWaterPct}%，待巩固 ${row.weakPct}%`}
                      className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-vellum-recess"
                    >
                      <defs>
                        <pattern
                          id={`${ochreStripePatternId}-row-${rowIndex}`}
                          width="4"
                          height="4"
                          patternUnits="userSpaceOnUse"
                          patternTransform="rotate(-45)"
                        >
                          <rect width="4" height="4" className="fill-vellum-ochre-wash" />
                          <line
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="4"
                            strokeWidth="2.2"
                            className="stroke-vellum-ochre"
                          />
                        </pattern>
                      </defs>
                      {indW > 0 ? (
                        <rect x={0} y={0} width={indW} height={8} className="fill-vellum-jade" />
                      ) : null}
                      {assistedW > 0 ? (
                        <rect
                          x={indW}
                          y={0}
                          width={assistedW}
                          height={8}
                          fill={`url(#${ochreStripePatternId}-row-${rowIndex})`}
                        />
                      ) : null}
                      {weakW > 0 ? (
                        <rect
                          x={indW + assistedW}
                          y={0}
                          width={weakW}
                          height={8}
                          className="fill-vellum-recess"
                        />
                      ) : null}
                    </svg>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </article>

      {/* 2. 48h Decay Horizon */}
      <article
        aria-label="48 小时遗忘地平线预警"
        data-insight-card="decay-horizon"
        className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Clock className="size-4 text-vellum-ochre" aria-hidden="true" />
              <h2 className="font-serif text-base font-semibold text-vellum-ink-1">
                2. 48 小时遗忘地平线预警
              </h2>
            </div>
            <p className="mt-1 text-xs text-vellum-ink-2">
              根据复习卡稳定性推演未来 48 小时记忆保持度，在跌破 85% 之前温柔提醒保鲜。
            </p>
          </div>
          <TransitionLink
            href="/opening/review"
            className="inline-flex items-center gap-1 rounded-lg bg-vellum-ochre-wash px-3 py-1.5 text-xs font-medium text-vellum-ochre transition hover:bg-vellum-hover"
          >
            开启保鲜微练
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </TransitionLink>
        </div>

        {decayHorizon48h.status === "insufficient_data" ? (
          <WarmEmptyNotice
            title="活跃复习卡满 3 张后生成 48 小时遗忘预警"
            description={`当前有 ${decayHorizon48h.activeSrsCards} 张已复习激活的卡片，还需 ${Math.max(
              0,
              decayHorizon48h.minRequiredCards - decayHorizon48h.activeSrsCards,
            )} 张（共 ${decayHorizon48h.minRequiredCards} 张）即可绘制未来 48 小时保持曲线。`}
            progressText={`${decayHorizon48h.activeSrsCards} / ${decayHorizon48h.minRequiredCards} 张复习卡`}
            ctaHref="/opening/review"
            ctaLabel="打开复习队列激活卡片"
          />
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-vellum-ink-2">
                活跃卡片 <strong className="tabular-nums text-vellum-ink-1">{decayHorizon48h.activeSrsCards}</strong>{" "}
                张 · 48h 内触及 85% 预警{" "}
                <strong className="tabular-nums text-vellum-ochre">
                  {decayHorizon48h.breachWithin48hCount}
                </strong>{" "}
                张
              </span>
              <span className="text-vellum-ink-3">实线：均值保持率 · 虚线：薄弱四分位</span>
            </div>

            <div className="overflow-hidden rounded-xl border border-vellum-hairline-faint bg-vellum-float p-3">
              <svg
                viewBox="0 0 600 180"
                role="img"
                aria-label={`48 小时记忆保持趋势，${decayHorizon48h.breachWithin48hCount} 张卡片即将触及 85% 保持线`}
                className="h-44 w-full"
              >
                {/* Safe zone above 85% and caution band below 85% */}
                <rect
                  x={44}
                  y={16}
                  width={532}
                  height={thresholdY - 16}
                  className="fill-vellum-pine-wash/45"
                />
                <rect
                  x={44}
                  y={thresholdY}
                  width={532}
                  height={148 - thresholdY}
                  className="fill-vellum-ochre-wash/55"
                />
                {/* 85% threshold line */}
                <line
                  x1={44}
                  y1={thresholdY}
                  x2={576}
                  y2={thresholdY}
                  strokeDasharray="4 4"
                  strokeWidth={1.25}
                  className="stroke-vellum-ochre"
                />
                <text
                  x={40}
                  y={thresholdY + 3}
                  textAnchor="end"
                  className="fill-vellum-ochre text-[10px] font-medium"
                >
                  85%
                </text>
                <text x={40} y={20} textAnchor="end" className="fill-vellum-ink-3 text-[10px]">
                  100%
                </text>
                <text x={40} y={148} textAnchor="end" className="fill-vellum-ink-3 text-[10px]">
                  0%
                </text>

                {/* Area and Curves */}
                {meanAreaPath ? (
                  <path d={meanAreaPath} className="fill-vellum-pine/15" />
                ) : null}
                {p25LinePath ? (
                  <path
                    d={p25LinePath}
                    fill="none"
                    strokeDasharray="5 3"
                    strokeWidth={1.75}
                    className="stroke-vellum-ochre"
                  />
                ) : null}
                {meanLinePath ? (
                  <path
                    d={meanLinePath}
                    fill="none"
                    strokeWidth={2.25}
                    className="stroke-vellum-pine"
                  />
                ) : null}

                {/* Curve data dots */}
                {decayHorizon48h.curvePoints.map((pt) => {
                  const cx = 44 + (pt.offsetHours / 48) * 532;
                  const cy = 16 + (1 - pt.meanRetrievability) * 132;
                  return (
                    <circle
                      key={pt.offsetHours}
                      cx={cx}
                      cy={cy}
                      r={3}
                      className="fill-vellum-paper stroke-vellum-pine"
                      strokeWidth={1.75}
                    />
                  );
                })}

                {/* X-axis labels */}
                {[0, 12, 24, 36, 48].map((hr) => {
                  const x = 44 + (hr / 48) * 532;
                  return (
                    <text
                      key={hr}
                      x={x}
                      y={168}
                      textAnchor="middle"
                      className="fill-vellum-ink-3 text-[10px]"
                    >
                      {hr}h
                    </text>
                  );
                })}
              </svg>
            </div>

            {decayHorizon48h.atRiskCards.length > 0 ? (
              <ul className="divide-y divide-vellum-hairline-faint rounded-xl border border-vellum-hairline-faint bg-vellum-float/70 px-4">
                {decayHorizon48h.atRiskCards.map((card) => (
                  <li
                    key={card.cardId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-vellum-ink-1">{card.frontPreview}</p>
                      {card.skillLabel ? (
                        <span className="text-[11px] text-vellum-ink-3">{card.skillLabel}</span>
                      ) : null}
                    </div>
                    <span className="shrink-0 rounded-full bg-vellum-ochre-wash px-2.5 py-0.5 tabular-nums font-medium text-vellum-ochre">
                      {card.hoursUntil85Pct <= 0.1
                        ? "已触及 85% 线"
                        : `${Math.round(card.hoursUntil85Pct)}h 后触及 85%`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-vellum-jade">
                未来 48 小时内暂无即将跌破 85% 保持线的复习卡，当前节奏平稳。
              </p>
            )}
          </div>
        )}
      </article>

      {/* 3. Root-Cause 4-Bucket Matrix */}
      <article
        aria-label="跨学科四类错因点阵"
        data-insight-card="root-cause-matrix"
        className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="size-4 text-vellum-crimson" aria-hidden="true" />
              <h2 className="font-serif text-base font-semibold text-vellum-ink-1">
                3. 跨学科四类错因点阵
              </h2>
            </div>
            <p className="mt-1 text-xs text-vellum-ink-2">
              点击任一非零格，直接展开对应代表错题的题干摘录与发生时间。
            </p>
          </div>
          <span className="text-xs tabular-nums text-vellum-ink-3">
            已归因 {rootCauseMatrix.classifiedFailures} 次
          </span>
        </div>

        {rootCauseMatrix.status === "insufficient_data" ? (
          <WarmEmptyNotice
            title="已归因错题满 4 次后展开四类错因矩阵"
            description={`当前已归因 ${rootCauseMatrix.classifiedFailures} 次失分记录，还需 ${Math.max(
              0,
              rootCauseMatrix.minRequiredFailures - rootCauseMatrix.classifiedFailures,
            )} 次（共 ${rootCauseMatrix.minRequiredFailures} 次）即可定位高频错因。${
              rootCauseMatrix.unclassifiedFailures > 0
                ? `另有 ${rootCauseMatrix.unclassifiedFailures} 次记录尚未完成归因。`
                : ""
            }`}
            progressText={`${rootCauseMatrix.classifiedFailures} / ${rootCauseMatrix.minRequiredFailures} 次已归因`}
          />
        ) : (
          <div className="mt-4 space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full border-separate border-spacing-1.5 text-left text-xs">
                <thead>
                  <tr>
                    <th className="py-1 pr-2 font-medium text-vellum-ink-2">课程 / 概念</th>
                    {CAUSE_META.map((cause) => (
                      <th
                        key={cause.key}
                        className="px-2 py-1 text-center font-medium text-vellum-ink-2"
                      >
                        <span className="hidden sm:inline">{cause.label}</span>
                        <span className="sm:hidden">{cause.shortLabel}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rootCauseMatrix.rows.map((row) => (
                    <tr key={row.groupKey}>
                      <td className="max-w-44 truncate py-1 pr-2 font-medium text-vellum-ink-1">
                        {row.label}
                      </td>
                      {CAUSE_META.map((cause) => {
                        const cellCount = row.counts[cause.key];
                        const isSelected =
                          selectedCauseCell?.groupKey === row.groupKey &&
                          selectedCauseCell?.bucket === cause.key;
                        return (
                          <td key={cause.key} className="text-center">
                            <button
                              type="button"
                              disabled={cellCount === 0}
                              aria-pressed={isSelected}
                              aria-label={`${row.label} ${cause.label} ${cellCount} 次`}
                              data-cause-cell={`${row.groupKey}:${cause.key}`}
                              onClick={() => {
                                if (cellCount <= 0) return;
                                setSelectedCauseCell((prev) =>
                                  prev?.groupKey === row.groupKey && prev?.bucket === cause.key
                                    ? null
                                    : {
                                        groupKey: row.groupKey,
                                        groupLabel: row.label,
                                        bucket: cause.key,
                                      },
                                );
                              }}
                              className={`inline-flex h-9 w-full min-w-14 items-center justify-center rounded-lg border tabular-nums transition disabled:cursor-default ${rootCauseCellClass(
                                cellCount,
                                isSelected,
                              )}`}
                            >
                              {cellCount > 0 ? cellCount : "·"}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {expandedCauseDetail ? (
              <div
                data-testid="root-cause-sample-panel"
                className="rounded-xl border border-vellum-pine/30 bg-vellum-float p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-vellum-ink-1">
                    {expandedCauseDetail.groupLabel} · {expandedCauseDetail.bucketLabel}（
                    {expandedCauseDetail.count} 次）
                  </span>
                  {expandedCauseDetail.sample ? (
                    <span className="tabular-nums text-vellum-ink-3">
                      {formatDateLabel(expandedCauseDetail.sample.occurredAt)}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 leading-relaxed text-vellum-ink-2">
                  {expandedCauseDetail.sample?.stemPreview ??
                    "该错因分类暂未附带题干摘录，可在课程练习记录中回看详情。"}
                </p>
              </div>
            ) : null}

            {rootCauseMatrix.unclassifiedFailures > 0 ? (
              <p className="text-xs text-vellum-ink-3">
                说明：另有 {rootCauseMatrix.unclassifiedFailures} 次练习失分记录尚未归入以上四类错因。
              </p>
            ) : null}
          </div>
        )}
      </article>

      {/* 4. 28-Day Effective Flow + Circadian Golden Window */}
      <article
        aria-label="28 天有效心流热力与生物黄金节律"
        data-insight-card="effective-flow"
        className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Flame className="size-4 text-vellum-pine" aria-hidden="true" />
              <h2 className="font-serif text-base font-semibold text-vellum-ink-1">
                4. 28 天有效心流热力 × 生物黄金节律
              </h2>
            </div>
            <p className="mt-1 text-xs text-vellum-ink-2">
              只统计有实际作答产出的专注时长，并对照四个时段的独立通过产出率。
            </p>
          </div>
          {effectiveFlow.status === "ready" ? (
            <span className="text-xs tabular-nums text-vellum-ink-2">
              {effectiveFlow.totalEffectiveMinutes} 分钟 · {effectiveFlow.validAttempts} 次专注练习
            </span>
          ) : null}
        </div>

        {effectiveFlow.status === "insufficient_data" ? (
          <WarmEmptyNotice
            title="积累有效专注练习后解锁 28 天节律热力"
            description={`近 28 天已记录 ${effectiveFlow.validAttempts} 次有效练习（需满 ${effectiveFlow.minRequiredAttempts} 次）与 ${effectiveFlow.totalEffectiveMinutes} 分钟有效投入（需满 ${effectiveFlow.minRequiredMinutes} 分钟）。`}
            progressText={`${effectiveFlow.validAttempts}/${effectiveFlow.minRequiredAttempts} 次 · ${effectiveFlow.totalEffectiveMinutes}/${effectiveFlow.minRequiredMinutes} 分钟`}
          />
        ) : (
          <div className="mt-4 grid gap-5 md:grid-cols-2">
            {/* 28-day heatmap grid */}
            <div className="rounded-xl border border-vellum-hairline-faint bg-vellum-float/70 p-4">
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="font-medium text-vellum-ink-1">近 28 天有效心流日历</span>
                <span className="text-[11px] text-vellum-ink-3">浅 → 深表示时长递增</span>
              </div>
              <div className="grid grid-cols-7 gap-1.5" role="list" aria-label="28 天专注热力格">
                {effectiveFlow.calendar28d.map((day) => (
                  <div
                    key={day.localDate}
                    role="listitem"
                    data-flow-level={day.level}
                    title={`${day.localDate}：${day.effectiveMinutes} 分钟（${day.attemptCount} 次）`}
                    aria-label={`${day.localDate} 有效学习 ${day.effectiveMinutes} 分钟，${day.attemptCount} 次练习`}
                    className={`flex aspect-square flex-col items-center justify-center rounded-md border text-[10px] tabular-nums ${FLOW_LEVEL_CELL_CLASSES[day.level]}`}
                  >
                    <span>{day.localDate.slice(8)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* 4 Circadian Bucket Bars */}
            <div className="rounded-xl border border-vellum-hairline-faint bg-vellum-float/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-1 text-xs">
                <span className="font-medium text-vellum-ink-1">生物黄金节律</span>
                {effectiveFlow.goldenWindow.status === "ready" &&
                effectiveFlow.goldenWindow.peakBucket ? (
                  <span className="rounded-full bg-vellum-pine-wash px-2 py-0.5 text-[11px] font-medium text-vellum-pine">
                    黄金时段：{CIRCADIAN_META[effectiveFlow.goldenWindow.peakBucket].label}
                  </span>
                ) : (
                  <span className="text-[11px] text-vellum-ink-3">跨时段记录不足，暂不定论</span>
                )}
              </div>

              <div className="space-y-3">
                {effectiveFlow.goldenWindow.buckets.map((bucket) => {
                  const meta = CIRCADIAN_META[bucket.bucket];
                  const isPeak =
                    effectiveFlow.goldenWindow.status === "ready" &&
                    effectiveFlow.goldenWindow.peakBucket === bucket.bucket;
                  return (
                    <div
                      key={bucket.bucket}
                      data-peak-bucket={isPeak ? "true" : "false"}
                      className={`rounded-lg border px-3 py-2 ${
                        isPeak
                          ? "border-vellum-pine/50 bg-vellum-pine-wash/45"
                          : "border-vellum-hairline-faint bg-vellum-paper"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-vellum-ink-1">
                          {meta.label}{" "}
                          <span className="font-normal text-vellum-ink-3">{meta.span}</span>
                        </span>
                        <span className="tabular-nums text-vellum-ink-2">
                          独立产出 {bucket.independentYieldPct}% · {bucket.effectiveMinutes} 分钟
                        </span>
                      </div>
                      <svg
                        viewBox="0 0 100 6"
                        preserveAspectRatio="none"
                        role="img"
                        aria-label={`${meta.label} 独立产出 ${bucket.independentYieldPct}%`}
                        className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-vellum-recess"
                      >
                        <rect
                          x={0}
                          y={0}
                          width={Math.max(0, Math.min(100, bucket.independentYieldPct))}
                          height={6}
                          className={isPeak ? "fill-vellum-pine" : "fill-vellum-jade/75"}
                        />
                      </svg>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </article>

      {/* 5. Multi-Source Digestion Funnel */}
      <article
        aria-label="多源原材消化漏斗"
        data-insight-card="digestion-funnel"
        className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FolderOpen className="size-4 text-vellum-pine" aria-hidden="true" />
              <h2 className="font-serif text-base font-semibold text-vellum-ink-1">
                5. 多源原材消化漏斗
              </h2>
            </div>
            <p className="mt-1 text-xs text-vellum-ink-2">
              追踪文档、网课与录音从上传、解析、关联练习到最终独立掌握的真实转化。
            </p>
          </div>
          <TransitionLink
            href="/opening/library"
            className="inline-flex items-center gap-1 rounded-lg border border-vellum-hairline bg-vellum-float px-3 py-1.5 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover"
          >
            前往资料库整理
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </TransitionLink>
        </div>

        {digestionFunnel.status === "insufficient_data" ? (
          <WarmEmptyNotice
            title="导入首份学习原材后开启消化追踪"
            description={`当前已收录 ${digestionFunnel.totalSources} 份学习资料，上传至少 ${digestionFunnel.minRequiredSources} 份文档、网课或录音即可追踪消化漏斗。`}
            progressText={`${digestionFunnel.totalSources} / ${digestionFunnel.minRequiredSources} 份资料`}
            ctaHref="/opening/library/new"
            ctaLabel="上传第一份资料"
          />
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            {digestionFunnel.tracks.map((track) => {
              const meta = MEDIA_TRACK_META[track.mediaTrack];
              const denom = Math.max(1, track.uploadedCount);
              const stages = [
                { key: "uploaded", label: "已上传", count: track.uploadedCount, bottleneck: false },
                {
                  key: "parse",
                  label: "已解析",
                  count: track.parsedCount,
                  bottleneck: track.bottleneckStage === "parse",
                },
                {
                  key: "link",
                  label: "已关联",
                  count: track.linkedCount,
                  bottleneck: track.bottleneckStage === "link",
                },
                {
                  key: "mastery",
                  label: "独立通过",
                  count: track.independentPassCount,
                  bottleneck: track.bottleneckStage === "mastery",
                },
              ];

              return (
                <div
                  key={track.mediaTrack}
                  className="flex flex-col justify-between rounded-xl border border-vellum-hairline-faint bg-vellum-float/75 p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <TrackIcon kind={meta.icon} />
                        <h3 className="font-serif text-sm font-semibold text-vellum-ink-1">
                          {meta.label}
                        </h3>
                      </div>
                      <span className="text-xs tabular-nums text-vellum-ink-3">
                        {track.uploadedCount} 份
                      </span>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {stages.map((stage) => {
                        const pct =
                          track.uploadedCount > 0
                            ? Math.round((stage.count / denom) * 100)
                            : 0;
                        return (
                          <div key={stage.key} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span
                                className={
                                  stage.bottleneck
                                    ? "font-medium text-vellum-ochre"
                                    : "text-vellum-ink-2"
                                }
                              >
                                {stage.label}
                              </span>
                              <span className="tabular-nums text-vellum-ink-1">{stage.count}</span>
                            </div>
                            <svg
                              viewBox="0 0 100 6"
                              preserveAspectRatio="none"
                              role="img"
                              aria-label={`${meta.label} ${stage.label} ${stage.count}`}
                              className="h-2 w-full overflow-hidden rounded-full bg-vellum-recess"
                            >
                              <rect
                                x={0}
                                y={0}
                                width={Math.max(0, Math.min(100, pct))}
                                height={6}
                                className={
                                  stage.bottleneck
                                    ? "fill-vellum-ochre"
                                    : stage.key === "mastery"
                                      ? "fill-vellum-jade"
                                      : "fill-vellum-pine"
                                }
                              />
                            </svg>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {track.bottleneckStage ? (
                    <div className="mt-3 rounded-lg bg-vellum-ochre-wash px-2.5 py-1.5 text-[11px] font-medium text-vellum-ochre">
                      {BOTTLENECK_LABELS[track.bottleneckStage]}
                    </div>
                  ) : track.uploadedCount > 0 ? (
                    <div className="mt-3 rounded-lg bg-vellum-jade-wash px-2.5 py-1.5 text-[11px] font-medium text-vellum-jade">
                      转化顺畅，无明显积压
                    </div>
                  ) : (
                    <div className="mt-3 text-[11px] text-vellum-ink-3">暂无此类资料</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </article>
    </section>
  );
}
