"use client";

import { TransitionLink } from "../../v3/motion/view-transition";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  Compass,
  FolderPlus,
  Layers,
  Mic,
  Play,
  RotateCcw,
  Target,
  Upload,
} from "lucide-react";
import {
  CONTINUUM_MASTERY_LABELS,
  type ContinuumCourseAssembly,
  type ContinuumMasteryState,
  type ContinuumScale,
  type ContinuumWorkspaceBootstrap,
} from "../types";
import type { ContinuumTaskSummary, FetchLike, TodayPlanSnapshot } from "../client";
import { ScaleOneInsights } from "./scale-one-insights";

export type ScaleOneDeskProps = {
  workspace: ContinuumWorkspaceBootstrap | null;
  activeCourse?: ContinuumCourseAssembly | null;
  initialTab?: DeskTab;
  todayPlan: TodayPlanSnapshot | null;
  tasks: ContinuumTaskSummary[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectCourse: (courseId: string, scale: ContinuumScale, nodeId?: string | null) => void;
  fetcher?: FetchLike;
};

type DeskTab = "today" | "insights";

const MASTERY_ORDER: ContinuumMasteryState[] = ["solid", "usable", "weak", "untested"];

function formatRelativeDate(iso: string | null): string {
  if (!iso) return "尚未记录";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBlockTime(isoOrTime: string): string {
  if (/^\d{2}:\d{2}/.test(isoOrTime)) return isoOrTime.slice(0, 5);
  const parsed = new Date(isoOrTime);
  if (Number.isNaN(parsed.getTime())) return isoOrTime;
  return parsed.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function ScaleOneDesk({
  workspace,
  activeCourse = null,
  initialTab = "today",
  todayPlan,
  tasks,
  loading,
  error,
  onRetry,
  onSelectCourse,
  fetcher,
}: ScaleOneDeskProps) {
  const [deskTab, setDeskTab] = useState<DeskTab>(initialTab);

  const taskMap = useMemo(() => {
    const map = new Map<string, ContinuumTaskSummary>();
    for (const task of tasks) {
      map.set(task.id, task);
    }
    return map;
  }, [tasks]);

  const aggregateMastery = useMemo(() => {
    const counts: Record<ContinuumMasteryState, number> = {
      solid: 0,
      usable: 0,
      weak: 0,
      untested: 0,
    };
    if (!workspace) return { counts, total: 0 };
    for (const course of workspace.courses) {
      for (const key of MASTERY_ORDER) {
        counts[key] += course.masteryCounts[key] ?? 0;
      }
    }
    const total = counts.solid + counts.usable + counts.weak + counts.untested;
    return { counts, total };
  }, [workspace]);

  const spectrumSegments = useMemo(() => {
    const total = aggregateMastery.total;
    if (total <= 0) return [];
    let cursor = 0;
    const classes: Record<ContinuumMasteryState, string> = {
      solid: "fill-vellum-jade",
      usable: "fill-vellum-pine",
      weak: "fill-vellum-ochre",
      untested: "fill-vellum-hairline-strong",
    };
    return MASTERY_ORDER.map((state) => {
      const width = (aggregateMastery.counts[state] / total) * 100;
      const seg = { state, x: cursor, width, className: classes[state] };
      cursor += width;
      return seg;
    }).filter((seg) => seg.width > 0);
  }, [aggregateMastery]);

  if (loading && !workspace) {
    return (
      <div className="mx-auto max-w-4xl px-5 py-10 md:px-10">
        <div className="space-y-4">
          <div className="h-8 w-44 animate-pulse rounded-lg bg-vellum-recess" />
          <div className="h-40 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/70" />
          <div className="h-32 animate-pulse rounded-2xl border border-vellum-hairline bg-vellum-recess/50" />
        </div>
      </div>
    );
  }

  if (error && !workspace) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-12 md:px-10">
        <section className="rounded-2xl border border-vellum-hairline bg-vellum-float p-6">
          <h2 className="font-serif text-lg font-semibold text-vellum-ink-1">暂时无法读取今日书桌</h2>
          <p className="mt-2 text-sm text-vellum-ink-2">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vellum-pine"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            重新加载
          </button>
        </section>
      </div>
    );
  }

  const courses = workspace?.courses ?? [];
  const resume = workspace?.recentResume ?? null;
  const plannedBlocks = todayPlan?.blocks ?? [];
  const activeTasks = tasks.filter((t) => t.status !== "done" && t.status !== "completed" && t.status !== "archived");

  return (
    <div className="mx-auto max-w-4xl px-5 py-7 pb-24 md:px-10 md:py-9">
      {/* Segmented Switch: 今日掌控 | 学情洞察 */}
      <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="全景视角切换"
          className="inline-flex rounded-xl border border-vellum-hairline bg-vellum-recess p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={deskTab === "today"}
            onClick={() => setDeskTab("today")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              deskTab === "today"
                ? "bg-vellum-paper text-vellum-ink-1 shadow-xs"
                : "text-vellum-ink-2 hover:text-vellum-ink-1"
            }`}
          >
            今日掌控
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskTab === "insights"}
            onClick={() => setDeskTab("insights")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
              deskTab === "insights"
                ? "bg-vellum-paper text-vellum-ink-1 shadow-xs"
                : "text-vellum-ink-2 hover:text-vellum-ink-1"
            }`}
          >
            学情洞察
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {courses.length > 0 ? (
            <button
              type="button"
              onClick={() => onSelectCourse(activeCourse?.course.id ?? courses[0]!.id, 5)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
            >
              <Play className="size-3 text-vellum-pine" aria-hidden="true" />
              网课/原材
            </button>
          ) : null}
          {courses.length > 0 ? (
            <button
              type="button"
              onClick={() => onSelectCourse(activeCourse?.course.id ?? courses[0]!.id, 5)}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
            >
              <Mic className="size-3 text-vellum-ochre" aria-hidden="true" />
              课堂双墨
            </button>
          ) : null}
          <TransitionLink
            href="/opening/sprint"
            className="inline-flex items-center gap-1 rounded-full border border-vellum-ochre/35 bg-vellum-ochre-wash/70 px-3 py-1.5 text-xs font-medium text-vellum-ochre transition hover:bg-vellum-ochre-wash"
          >
            <Target className="size-3.5" aria-hidden="true" />
            考前冲刺
          </TransitionLink>
          <TransitionLink
            href="/opening/library/new"
            className="inline-flex items-center gap-1.5 rounded-full border border-vellum-hairline bg-vellum-float px-3 py-1.5 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover"
          >
            <Upload className="size-3.5 text-vellum-pine" aria-hidden="true" />
            导入资料
          </TransitionLink>
          <TransitionLink
            href="/opening/courses/new"
            className="inline-flex items-center gap-1.5 rounded-full border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-xs font-medium text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            <FolderPlus className="size-3.5" aria-hidden="true" />
            新建课程
          </TransitionLink>
        </div>
      </div>

      {deskTab === "insights" ? (
        <ScaleOneInsights
          courses={courses}
          fetcher={fetcher}
          onSelectCourse={onSelectCourse}
        />
      ) : (
        <div className="space-y-7">
          {/* Real Reunion Triage Banner — ONLY when workspace.reunionNeeded is true */}
          {workspace?.reunionNeeded ? (
            <section
              aria-label="重逢梳理提醒"
              className="rounded-2xl border border-vellum-ochre/40 bg-vellum-ochre-wash px-5 py-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-semibold tracking-wide text-vellum-ochre">
                    欢迎回到书桌
                    {workspace.daysSinceLastStudy != null
                      ? ` · 距上次学习已过 ${workspace.daysSinceLastStudy} 天`
                      : ""}
                  </div>
                  <p className="text-sm leading-relaxed text-vellum-ink-1">
                    {workspace.dueReviewCount > 0
                      ? `当前有 ${workspace.dueReviewCount} 项待复习内容，可以先用 5 分钟快速复盘，再接续主线。`
                      : "先从上次停下的概念重新热身，不必一口气补完所有积压。"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <TransitionLink
                    href="/opening/review"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-ochre px-3.5 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
                  >
                    去复习队列
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </TransitionLink>
                  {resume ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectCourse(resume.courseId, resume.scale, resume.nodeId)
                      }
                      className="rounded-lg border border-vellum-ochre/40 bg-vellum-paper px-3.5 py-2 text-xs font-medium text-vellum-ochre transition hover:bg-vellum-hover"
                    >
                      直接续学上次进度
                    </button>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          {/* Warm Vellum "继续学习" Hero with Left Ink Hairline & Live Note Snapshot */}
          <section
            aria-label="继续学习"
            className="relative overflow-hidden rounded-2xl border border-vellum-hairline bg-vellum-float p-6 pl-7 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-vellum-pine"
          >
            {resume ? (
              <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_250px] md:items-start">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold tracking-wider text-vellum-pine">
                    上次驻留 · {formatRelativeDate(resume.updatedAt)}
                  </div>
                  <h1 className="mt-2 font-serif text-2xl font-semibold leading-snug text-vellum-ink-1">
                    {resume.courseTitle}
                  </h1>
                  <p className="mt-1.5 text-sm text-vellum-ink-2">
                    {resume.activityTitle
                      ? `上次推进：${resume.activityTitle}`
                      : "回到上次停驻的概念处，保持连续思考节奏。"}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        onSelectCourse(resume.courseId, resume.scale, resume.nodeId)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
                    >
                      接续学习
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectCourse(resume.courseId, 2, resume.nodeId)}
                      className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium text-vellum-pine transition hover:bg-vellum-pine-wash/60"
                    >
                      先看全章脉络图
                      <ArrowUpRight className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectCourse(resume.courseId, 3, resume.nodeId)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
                    >
                      <Layers className="size-3.5" aria-hidden="true" />
                      章节骨架
                    </button>
                  </div>
                </div>
                <div className="space-y-2.5 rounded-xl border border-vellum-hairline-faint bg-vellum-recess/55 p-3.5 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-vellum-ink-3">
                    <span>书桌最近留痕</span>
                    <TransitionLink
                      href="/opening/review"
                      className="font-medium text-vellum-ochre hover:underline"
                    >
                      待复习 {workspace?.dueReviewCount ?? 0} 项
                    </TransitionLink>
                  </div>
                  {(() => {
                    const snapNote =
                      activeCourse && activeCourse.course.id === resume.courseId
                        ? (resume.nodeId ? activeCourse.state.notesByNode[resume.nodeId] : null) ??
                          Object.values(activeCourse.state.notesByNode).find((v) => v.trim())
                        : null;
                    return snapNote ? (
                      <p className="line-clamp-4 whitespace-pre-line font-serif text-[12px] leading-relaxed text-vellum-ink-1">
                        {snapNote}
                      </p>
                    ) : (
                      <p className="font-serif text-[12px] leading-relaxed text-vellum-ink-2">
                        点击左侧「接续学习」直接进入无框书页流，支持原位展开推演、动态实验与行间共笔。
                      </p>
                    );
                  })()}
                </div>
              </div>
            ) : courses.length > 0 ? (
              <div className="space-y-3">
                <div className="text-xs font-medium tracking-wide text-vellum-pine">
                  今日开卷
                </div>
                <h1 className="font-serif text-2xl font-semibold text-vellum-ink-1">
                  选一门课程，进入静谧暖纸精学
                </h1>
                <p className="text-sm text-vellum-ink-2">
                  点击下方任意课程卡片，即可在骨架与精学之间平滑缩放，同步保存手记与折耳书签。
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onSelectCourse(
                        courses[0]!.id,
                        courses[0]!.resumeNodeId ? 4 : 3,
                        courses[0]!.resumeNodeId,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
                  >
                    进入「{courses[0]!.title}」
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-xs font-medium tracking-wide text-vellum-pine">
                  静谧暖纸书桌
                </div>
                <h1 className="font-serif text-2xl font-semibold text-vellum-ink-1">
                  书桌尚空，从第一门课程或讲义开始
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-vellum-ink-2">
                  导入一份讲义、教材或课堂资料，或创建第一门课程后，这里会自动整理知识脉络、复习节奏与闭卷练习。
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <TransitionLink
                    href="/opening/courses/new"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-vellum-pine px-4 py-2 text-xs font-medium text-vellum-paper transition hover:opacity-90"
                  >
                    <FolderPlus className="size-3.5" aria-hidden="true" />
                    创建第一门课程
                  </TransitionLink>
                  <TransitionLink
                    href="/opening/library/new"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-vellum-hairline bg-vellum-paper px-3.5 py-2 text-xs font-medium text-vellum-ink-1 transition hover:bg-vellum-hover"
                  >
                    <Upload className="size-3.5 text-vellum-pine" aria-hidden="true" />
                    上传学习原材
                  </TransitionLink>
                </div>
              </div>
            )}
          </section>

          {/* Global 4-State Mastery Spectrum */}
          {aggregateMastery.total > 0 ? (
            <section
              aria-label="全局知识掌握分布"
              className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-vellum-ink-1">全局掌握分布</span>
                <span className="tabular-nums text-vellum-ink-2">
                  稳固 {aggregateMastery.counts.solid} · 可用 {aggregateMastery.counts.usable} ·{" "}
                  <strong className="font-semibold text-vellum-ochre">
                    薄弱 {aggregateMastery.counts.weak}
                  </strong>{" "}
                  · 未测 {aggregateMastery.counts.untested}
                </span>
              </div>
              <svg
                viewBox="0 0 100 4"
                preserveAspectRatio="none"
                role="img"
                aria-label={`稳固 ${aggregateMastery.counts.solid}，可用 ${aggregateMastery.counts.usable}，薄弱 ${aggregateMastery.counts.weak}，未测 ${aggregateMastery.counts.untested}`}
                className="mt-3 h-2 w-full overflow-hidden rounded-full bg-vellum-recess"
              >
                {spectrumSegments.map((seg) => (
                  <rect
                    key={seg.state}
                    x={seg.x}
                    y={0}
                    width={seg.width}
                    height={4}
                    className={seg.className}
                  />
                ))}
              </svg>
              {activeCourse && activeCourse.knowledge.nodes.length > 0 ? (
                <div className="mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-vellum-hairline-faint pt-3 text-xs">
                  <span className="text-[11px] text-vellum-ink-3">今日最短提分路径：</span>
                  {activeCourse.knowledge.nodes
                    .filter((n) => n.kind !== "chapter")
                    .sort((a, b) => {
                      const rank = { weak: 0, untested: 1, usable: 2, solid: 3 };
                      return rank[a.masteryState] - rank[b.masteryState];
                    })
                    .slice(0, 3)
                    .map((n, idx) => (
                      <span key={n.id} className="inline-flex items-center gap-1.5">
                        {idx > 0 ? <span className="text-vellum-ink-4">→</span> : null}
                        <button
                          type="button"
                          onClick={() => onSelectCourse(activeCourse.course.id, 4, n.id)}
                          className="rounded-full bg-vellum-recess px-2.5 py-0.5 text-[11.5px] text-vellum-ink-1 transition hover:bg-vellum-pine-wash hover:text-vellum-pine"
                        >
                          {idx + 1}. {n.label}
                        </button>
                      </span>
                    ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Today's Planned Blocks & Tasks */}
          <section
            aria-label="今日安排"
            className="rounded-2xl border border-vellum-hairline bg-vellum-paper p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="size-4 text-vellum-pine" aria-hidden="true" />
                <h2 className="font-serif text-base font-semibold text-vellum-ink-1">今日安排</h2>
                {todayPlan ? (
                  <span className="text-xs text-vellum-ink-3">{todayPlan.date}</span>
                ) : null}
              </div>
              <TransitionLink
                href="/opening/settings/planning"
                className="text-xs font-medium text-vellum-pine hover:underline"
              >
                调整计划
              </TransitionLink>
            </div>

            {plannedBlocks.length > 0 ? (
              <ul className="mt-4 divide-y divide-vellum-hairline-faint">
                {plannedBlocks.map((block) => {
                  const task = taskMap.get(block.taskId);
                  return (
                    <li
                      key={`${block.taskId}-${block.start}`}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-vellum-ink-1">
                          {task?.title ?? "计划学习时段"}
                        </div>
                        <div className="mt-0.5 text-xs text-vellum-ink-2">{block.reason}</div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="rounded-md bg-vellum-recess px-2 py-1 text-xs tabular-nums text-vellum-ink-2">
                          {formatBlockTime(block.start)} – {formatBlockTime(block.end)}
                        </span>
                        {task?.courseId ? (
                          <button
                            type="button"
                            onClick={() => onSelectCourse(task.courseId!, 4)}
                            className="text-xs font-medium text-vellum-pine hover:underline"
                          >
                            进入
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : activeTasks.length > 0 ? (
              <ul className="mt-4 divide-y divide-vellum-hairline-faint">
                {activeTasks.slice(0, 5).map((task) => (
                  <li
                    key={task.id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <span className="truncate text-sm text-vellum-ink-1">{task.title}</span>
                    {task.courseId ? (
                      <button
                        type="button"
                        onClick={() => onSelectCourse(task.courseId!, 3)}
                        className="shrink-0 text-xs font-medium text-vellum-pine hover:underline"
                      >
                        打开课程
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-vellum-ink-2">
                今日尚未排入固定时间块。你可以直接从下方课程书架开启精学，或前往计划设置生成日程。
              </p>
            )}
          </section>

          {/* Course Shelf */}
          <section aria-label="在学课程书架" className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="size-4 text-vellum-pine" aria-hidden="true" />
                <h2 className="font-serif text-base font-semibold text-vellum-ink-1">课程书架</h2>
              </div>
              <span className="text-xs text-vellum-ink-3">共 {courses.length} 门</span>
            </div>

            {courses.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-vellum-hairline-strong bg-vellum-recess/40 px-5 py-8 text-center">
                <Compass className="mx-auto size-6 text-vellum-ink-3" aria-hidden="true" />
                <p className="mt-2 text-sm text-vellum-ink-2">
                  还没有已建课程。创建课程后，这里的书架会展示真实的掌握进度与最近节点。
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {courses.map((course) => (
                  <article
                    key={course.id}
                    className="group flex flex-col justify-between rounded-2xl border border-vellum-hairline bg-vellum-float p-5 transition hover:border-vellum-pine/40 hover:bg-vellum-hover/40"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-serif text-base font-semibold text-vellum-ink-1">
                          {course.title}
                        </h3>
                        <span className="shrink-0 rounded-full bg-vellum-recess px-2 py-0.5 text-xs tabular-nums text-vellum-ink-2">
                          {course.nodeCount} 节点
                        </span>
                      </div>
                      {course.description ? (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-vellum-ink-2">
                          {course.description}
                        </p>
                      ) : null}

                      {/* Interactive Mastery Heat-Grid when Active Course Matches, plus 4-State Breakdown */}
                      {activeCourse && activeCourse.course.id === course.id && activeCourse.knowledge.nodes.length > 0 ? (
                        <div className="mt-3.5 space-y-1.5">
                          <div className="text-[10.5px] text-vellum-ink-3">
                            知识点掌握热力格（点击任意格直达精学）
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {activeCourse.knowledge.nodes
                              .filter((n) => n.kind !== "chapter")
                              .map((n) => {
                                const sq =
                                  n.masteryState === "solid"
                                    ? "bg-vellum-jade"
                                    : n.masteryState === "usable"
                                      ? "bg-vellum-pine"
                                      : n.masteryState === "weak"
                                        ? "bg-vellum-ochre"
                                        : "bg-vellum-hairline-strong/70";
                                return (
                                  <button
                                    key={n.id}
                                    type="button"
                                    title={`${n.label}（${CONTINUUM_MASTERY_LABELS[n.masteryState]}）`}
                                    aria-label={`进入 ${n.label}`}
                                    onClick={() => onSelectCourse(course.id, 4, n.id)}
                                    className={`size-3.5 rounded-[3px] transition hover:scale-125 ${sq}`}
                                  />
                                );
                              })}
                          </div>
                        </div>
                      ) : null}

                      {/* Honest 4-State Mastery Breakdown */}
                      <dl className="mt-4 grid grid-cols-4 gap-1.5 text-center text-xs">
                        <div className="rounded-lg bg-vellum-jade-wash px-1.5 py-1">
                          <dt className="text-[11px] text-vellum-jade">稳固</dt>
                          <dd className="font-semibold tabular-nums text-vellum-jade">
                            {course.masteryCounts.solid}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-vellum-pine-wash px-1.5 py-1">
                          <dt className="text-[11px] text-vellum-pine">可用</dt>
                          <dd className="font-semibold tabular-nums text-vellum-pine">
                            {course.masteryCounts.usable}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-vellum-ochre-wash px-1.5 py-1">
                          <dt className="text-[11px] text-vellum-ochre">薄弱</dt>
                          <dd className="font-semibold tabular-nums text-vellum-ochre">
                            {course.masteryCounts.weak}
                          </dd>
                        </div>
                        <div className="rounded-lg bg-vellum-recess px-1.5 py-1">
                          <dt className="text-[11px] text-vellum-ink-3">未测</dt>
                          <dd className="font-semibold tabular-nums text-vellum-ink-2">
                            {course.masteryCounts.untested}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-vellum-hairline-faint pt-3 text-xs">
                      <span className="text-vellum-ink-3">
                        {course.sourceCount} 份资料
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectCourse(course.id, 3, course.resumeNodeId)}
                          className="text-vellum-ink-2 hover:text-vellum-ink-1"
                        >
                          看骨架
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectCourse(course.id, 4, course.resumeNodeId)}
                          className="inline-flex items-center gap-1 font-medium text-vellum-pine hover:underline"
                        >
                          去精学
                          <ArrowRight className="size-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
