"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, FileText, Trash2, Upload } from "lucide-react";
import { MasteryDot, PrimaryActionButton, VerificationBadge } from "@aistudy/ui";
import {
  courseForSubject,
  courseShortLabelForSubject,
  type CourseScope,
  type FocusedCourseId,
} from "./studio-course-scope";
import { FREE_EXPLORE_MODULES, type FreeExploreModule } from "./free-explore-curriculum";
import type { StudioUploadedMaterial } from "./studio-local-store";
import type { WorkbenchSubject } from "./workbench-contract";
import { DEFAULT_LIGHT_REVIEW_CARDS, type PersistedReviewCard } from "./workbench-local-store";

const TODAY_CANDIDATES: readonly {
  title: string;
  reason: string;
  subject: WorkbenchSubject;
  problemId?: string;
}[] = [
  {
    title: "今天先做一道极限题。",
    reason: "前天你在约分变形时把正负号写反了，今天换组数字，独立试一次。",
    subject: "math_lf1",
    problemId: "lf1_3_2",
  },
  {
    title: "今天试一道根式有理化极限。",
    reason: "上次含根号分子乘共轭后，分母容易漏乘同一个共轭因式，今天独立练透一次。",
    subject: "math_lf3",
    problemId: "lf3_rad_0",
  },
  {
    title: "今天巩固一道 408 页表与快表轨迹。",
    reason: "昨天在首次访存未命中快表时漏了一步查页表，趁热独立填一遍。",
    subject: "cs408_pages",
  },
  {
    title: "今天追踪一道 408 TCP 拥塞控制轨迹。",
    reason: "上次把三次冗余 ACK 快恢复和超时重传混在一起，今天独立填一遍 cwnd 和 ssthresh。",
    subject: "cs408_tcp",
    problemId: "cs408_tcp_0",
  },
  {
    title: "今天试一道洛必达条件判别题。",
    reason: "前几天在非 0/0 型分式上容易习惯性直接求导，今天独立辨认一次。",
    subject: "math_lf2",
    problemId: "lf2_trap_0",
  },
];

/**
 * Today Focus Surface (Conclusion #6):
 * 1 sentence + 1 real reason + 1 primary CTA + "换一件" + chapter ○/● checklist.
 * Zero dashboards, zero knowledge maps, zero streak flames.
 */
export function TodayFocusSurface({
  courseScope = "all",
  onChangeCourseScope,
  onStartTask,
  onOpenExplore,
  onOpenAgent,
  solidCountDelta = 0,
  practiceCountDelta = 0,
  cs408SolidDelta = 0,
  cs408PracticeDelta = 0,
}: {
  courseScope?: CourseScope;
  onChangeCourseScope?: (scope: CourseScope) => void;
  onStartTask: (subject: WorkbenchSubject, problemId?: string) => void;
  onOpenExplore?: (moduleId?: string) => void;
  onOpenAgent?: () => void;
  solidCountDelta?: number;
  practiceCountDelta?: number;
  cs408SolidDelta?: number;
  cs408PracticeDelta?: number;
}) {
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [openChapter, setOpenChapter] = useState<string>("ch1");
  const scopedCandidates =
    courseScope === "all"
      ? TODAY_CANDIDATES
      : TODAY_CANDIDATES.filter(c => courseForSubject(c.subject) === courseScope);
  const current = scopedCandidates[candidateIdx % Math.max(1, scopedCandidates.length)] ?? TODAY_CANDIDATES[0]!;

  return (
    <section data-testid="today-focus-surface" aria-label="今天" className="mx-auto mt-3 max-w-[720px]">
      {onChangeCourseScope ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-cap font-medium text-text-2">跨课统筹 · 按范围筛选今日推进</span>
          <div role="group" aria-label="今日课程范围" className="studio-v11-lens inline-flex gap-0.5 rounded-pill p-0.5">
            {(
              [
                { id: "all", label: "全部课程" },
                { id: "math", label: "只看高数" },
                { id: "cs408", label: "只看 408" },
              ] as const
            ).map(sc => (
              <button
                key={sc.id}
                type="button"
                aria-pressed={courseScope === sc.id}
                onClick={() => {
                  onChangeCourseScope(sc.id);
                  setCandidateIdx(0);
                }}
                className={`min-h-7 rounded-pill px-2.5 text-cap font-medium transition-colors ${
                  courseScope === sc.id ? "studio-v11-lens-active text-studio-pine" : "text-text-2 hover:text-text"
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <article className="studio-v11-sheet rounded-card border border-line p-6 sm:p-8">
        <h1 className="font-serif text-[25px] font-semibold leading-[1.36] tracking-[-0.02em] text-text sm:text-[28px]">
          {current.title}
        </h1>
        <p className="mt-2.5 mb-6 font-serif text-read-lg leading-relaxed text-text-2">{current.reason}</p>
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryActionButton
            className="flex-1 sm:flex-none"
            onClick={() => onStartTask(current.subject, current.problemId)}
          >
            开始做
          </PrimaryActionButton>
          <button
            type="button"
            onClick={() => setCandidateIdx(i => (i + 1) % Math.max(1, scopedCandidates.length))}
            className="studio-v11-keycap min-h-11 flex-1 rounded-ctl border border-line-strong bg-surface px-4 text-ui-lg font-medium text-text hover:bg-studio-well focus-visible:outline-2 focus-visible:outline-focus-ring sm:flex-none"
          >
            换一件
          </button>
          {onOpenExplore ? (
            <button
              type="button"
              onClick={() => onOpenExplore()}
              className="min-h-10 rounded-md px-2.5 text-ui-lg font-medium text-studio-pine hover:bg-studio-pine-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              先自由看讲义
            </button>
          ) : null}
          {onOpenAgent ? (
            <button
              type="button"
              onClick={onOpenAgent}
              className="min-h-10 rounded-md px-2.5 text-ui-lg font-medium text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              问 AI 助手
            </button>
          ) : null}
        </div>
      </article>

      <div aria-label="章节学习进度" className="mt-7 border-t border-line">
        <div className="flex items-center justify-between px-1 py-3">
          <strong className="text-read font-semibold text-text">章节进度</strong>
          <span className="inline-flex items-center gap-1.5 text-ui-lg font-medium text-text-2">
            <MasteryDot solid />
            <span>独立做对</span>
            <span>·</span>
            <MasteryDot solid={false} />
            <span>练过</span>
          </span>
        </div>

        {[
          {
            id: "ch1",
            title: "高等数学 · 第 1 章 函数与极限",
            summary: (
              <span className="inline-flex items-center gap-2 font-mono text-ui-lg tabular-nums">
                <span className="inline-flex items-center gap-1 font-semibold text-verified">
                  <MasteryDot solid /> {2 + solidCountDelta}
                </span>
                <span className="text-text-2">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-text-2">
                  <MasteryDot solid={false} /> {1 + practiceCountDelta}
                </span>
              </span>
            ),
            items: [
              { solid: true, text: "1.1 有理分式去心约分极限 · 无提示一次做对", subject: "math_lf1" as WorkbenchSubject, problemId: "lf1_3_2" },
              { solid: false, text: "1.2 洛必达条件识别 · 看 1 条提示后做通（待回温独立做新变式）", subject: "math_lf2" as WorkbenchSubject, problemId: "lf2_trap_0" },
              { solid: false, text: "1.3 根式有理化 0/0 极限 · 共轭消根号与系数保留", subject: "math_lf3" as WorkbenchSubject, problemId: "lf3_rad_0" },
            ],
          },
          {
            id: "ch2",
            title: "高等数学 · 第 2 章 导数与微分",
            summary: <span className="text-ui-lg font-medium text-text-2">还没开始</span>,
            items: [{ solid: null, text: "还没有做题记录，先从第 1 章收尾再往下走。", subject: "math_lf1" as WorkbenchSubject, problemId: "lf1_3_2" }],
          },
          {
            id: "ch3",
            title: "计算机 408 · 虚存与拥塞控制",
            summary: (
              <span className="inline-flex items-center gap-2 font-mono text-ui-lg tabular-nums">
                <span className="inline-flex items-center gap-1 font-semibold text-verified">
                  <MasteryDot solid /> {cs408SolidDelta}
                </span>
                <span className="text-text-2">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-text-2">
                  <MasteryDot solid={false} /> {1 + cs408PracticeDelta}
                </span>
              </span>
            ),
            items: [
              { solid: false, text: "3.1 两级页表与快表 LRU 淘汰 · 12 组真题变式", subject: "cs408_pages" as WorkbenchSubject, problemId: "cs408_pages_v1" },
              { solid: null, text: "3.2 TCP Reno / NewReno 拥塞控制 · 12 组状态轨迹", subject: "cs408_tcp" as WorkbenchSubject, problemId: "cs408_tcp_0" },
            ],
          },
        ].map(ch => {
          const expanded = openChapter === ch.id;
          return (
            <div key={ch.id} className="border-b border-line">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpenChapter(expanded ? "" : ch.id)}
                className="flex min-h-[52px] w-full items-center justify-between gap-3 px-1 py-3 text-left text-read-lg font-medium text-text hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <span>{ch.title}</span>
                <span className="inline-flex shrink-0 items-center gap-2">
                  {ch.summary}
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={`text-text-2 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
                  />
                </span>
              </button>
              {expanded ? (
                <div className="grid gap-1.5 pb-3.5 pl-2 pr-1 text-ui-lg text-text-2">
                  {ch.items.map((item, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onStartTask(item.subject, item.problemId)}
                      className="flex min-h-10 w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      <span className="inline-flex items-baseline gap-2">
                        {item.solid !== null ? <MasteryDot solid={item.solid} /> : null}
                        <span>{item.text}</span>
                      </span>
                      <span aria-hidden="true" className="shrink-0 font-semibold text-text">›</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Calm Collapsible Anti-Dashboard Insight Strip (V10.8 Honest Mastery Contrast — Collapsed by Default) */}
      <details className="mt-5 rounded-card border border-line bg-studio-panel px-4 py-3 text-ui-lg text-text-2">
        <summary className="cursor-pointer select-none list-none font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
          展开诚实学情对照（独立做对 ● {2 + solidCountDelta + cs408SolidDelta} · 练过待巩固 ○ {2 + practiceCountDelta + cs408PracticeDelta}） ▾
        </summary>
        <div className="mt-3 space-y-2.5 border-t border-line pt-3">
          <p className="text-ui leading-relaxed text-text-2">
            系统把「看过提示/轻辨练过 ○」和「无提示独立做对 ●」严格分开记，不混为一谈。
          </p>
          <div className="flex flex-wrap gap-2 text-cap">
            <span className="rounded-pill border border-line bg-surface px-2.5 py-1 text-text">
              近期主要失分：约分符号反了 · 非 0/0 型习惯直接求导
            </span>
            <span className="rounded-pill border border-studio-pine-border bg-studio-pine-soft px-2.5 py-1 font-medium text-studio-pine">
              最稳突破：先自由学看反例，再回桌前独立做 1 道新变式点亮 ●
            </span>
          </div>
        </div>
      </details>
    </section>
  );
}

/**
 * Gentle Review Surface (Conclusion #7 + Wave 4B P1 #10):
 * - Neutral badge capped at 3, zero red alerts, zero streak flames.
 * - Phone 3-min one-handed light cards (min-h-[100dvh] flexible flow, sticky bottom CTA, ○ only).
 * - >7d away gentle <60s recalibration + honest daily-cap spreading preview.
 */
export function GentleReviewSurface({
  embedded = false,
  pendingCards = DEFAULT_LIGHT_REVIEW_CARDS,
  dailyCap = 3,
  reviewedTodayCount = 0,
  onCompleteCard,
  onResetReview,
  onLaunchDesktopVariant,
  onReturnToday,
  onApplyDailyCap,
}: {
  embedded?: boolean;
  pendingCards?: readonly PersistedReviewCard[];
  dailyCap?: number;
  reviewedTodayCount?: number;
  onCompleteCard?: (cardId: string) => void;
  onResetReview?: () => void;
  onLaunchDesktopVariant: (subject?: WorkbenchSubject) => void;
  onReturnToday: () => void;
  onApplyDailyCap: (cap: number) => void;
}) {
  const [mode, setMode] = useState<"light" | "away7">("light");
  // Dot Wave 8 P1 #4: Bind selection & confirmed state strictly to card.id so queue head mutations never mis-complete a new card.
  const [selection, setSelection] = useState<{ cardId: string; optId: string; confirmed: boolean } | null>(null);
  const [awayCap, setAwayCap] = useState(dailyCap);

  const visibleCap = Math.max(1, Math.min(5, dailyCap));
  const remainingToday = Math.max(0, visibleCap - reviewedTodayCount);
  const activeDeck = pendingCards.slice(0, remainingToday);
  const card = activeDeck[0];
  const selectedOpt = card && selection?.cardId === card.id ? selection.optId : null;
  const confirmed = Boolean(card && selection?.cardId === card.id && selection.confirmed);
  const totalInBatch = Math.max(1, Math.min(visibleCap, reviewedTodayCount + pendingCards.length));
  const currentStepNum = Math.min(totalInBatch, reviewedTodayCount + 1);
  const weekTotal = awayCap * 7;
  const deferred = Math.max(0, 47 - weekTotal);

  function handleLightConfirm() {
    if (!card || !selectedOpt) return;
    if (confirmed && selection?.cardId === card.id) {
      const finishedId = card.id;
      setSelection(null);
      onCompleteCard?.(finishedId);
      return;
    }
    setSelection({ cardId: card.id, optId: selectedOpt, confirmed: true });
  }

  return (
    <section
      data-testid="gentle-review-surface"
      aria-label="回温"
      className={embedded ? "w-full pb-2" : "mx-auto mt-4 max-w-[680px]"}
    >
      {!embedded ? (
        <div className="mb-3.5 flex flex-wrap items-end justify-between gap-2.5">
          <div>
            <h1 className="font-serif text-[24px] font-semibold leading-tight text-text">回温</h1>
            <p className="mt-1 text-ui-lg text-text-2">温习前几天做过的题，保持手感，每天最多排 {visibleCap} 道</p>
          </div>
          {mode === "away7" ? (
            <button
              type="button"
              onClick={() => setMode("light")}
              className="studio-v11-keycap min-h-10 rounded-pill px-4 text-ui-lg font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              返回今日轻辨卡
            </button>
          ) : null}
        </div>
      ) : null}

      {mode === "light" ? (
        <div className={embedded ? "" : "desk-mat"}>
        <article
          className={
            embedded
              ? "studio-v11-sheet flex flex-col rounded-[17px] p-4 sm:p-5"
              : "studio-v11-sheet flex flex-col rounded-[17px] p-5 sm:p-7"
          }
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <span className="inline-flex items-center gap-2 font-mono text-ui tabular-nums text-text-2">
              <span>{card ? `第 ${currentStepNum} 张 · 共 ${totalInBatch} 张` : `今日已温习 ${reviewedTodayCount} 张`}</span>
              {card ? (
                <span className="rounded-pill bg-studio-pine-soft px-2.5 py-0.5 font-sans text-cap font-medium text-studio-pine">
                  {courseShortLabelForSubject(card.sourceSubject)}
                </span>
              ) : null}
              {card?.fromWorkbenchMistake ? (
                <span className="rounded-pill bg-studio-well px-2.5 py-0.5 font-sans text-cap font-medium text-text-2">
                  刚做错已入队
                </span>
              ) : null}
            </span>
            <span className="inline-flex items-center gap-1 text-cap text-text-2">
              <span>仅记练过</span>
              <MasteryDot solid={false} />
              <span>· 拿独立会</span>
              <MasteryDot solid />
              <span>请做新题</span>
            </span>
          </div>

          {card ? (
            <div className="flex flex-1 flex-col">
              <p className="font-serif text-[16px] font-medium leading-relaxed text-text sm:text-[17px]">{card.prompt}</p>
              <div className="studio-v16-fold my-3 overflow-x-auto px-4 py-3 font-[family-name:var(--font-math)] text-[17.5px] text-text sm:text-[18.5px]">
                {card.stackedFrac ? (
                  <div className="inline-flex items-center gap-2.5 whitespace-nowrap">
                    <span className="inline-flex flex-col items-center leading-tight">
                      <span>lim</span>
                      <span className="text-[13px] text-text-2">{card.stackedFrac.approach}</span>
                    </span>
                    <span className="inline-flex flex-col items-center leading-tight">
                      <span className="border-b-[1.5px] border-ink px-2 pb-0.5">{card.stackedFrac.num}</span>
                      <span className="px-2 pt-0.5">{card.stackedFrac.den}</span>
                    </span>
                  </div>
                ) : (
                  card.math
                )}
              </div>

              <div role="radiogroup" aria-label="辨认选项" className="my-2.5 grid gap-2">
                {card.options.map(opt => {
                  const checked = selectedOpt === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      disabled={confirmed}
                      onClick={() => setSelection({ cardId: card.id, optId: opt.id, confirmed: false })}
                      className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-ctl px-4 py-2.5 text-left text-ui-lg font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
                        checked
                          ? "border-l-[3px] border-l-studio-pine bg-studio-pine-soft/75 text-text"
                          : "bg-studio-well/65 text-text hover:bg-studio-well"
                      }`}
                    >
                      <span>{opt.text}</span>
                      <span
                        aria-hidden="true"
                        className={`grid size-4 shrink-0 place-items-center rounded-pill border-2 ${
                          checked ? "border-studio-pine" : "border-line-strong"
                        }`}
                      >
                        {checked ? <span className="size-2 rounded-pill bg-studio-pine" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedOpt && !confirmed ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="mb-2.5 rounded-pill bg-studio-well/70 px-3.5 py-1.5 text-ui text-text-2"
                >
                  已选定一项 · 点右侧「确认」查看思路核对
                </p>
              ) : null}

              {confirmed ? (
                <div
                  role="status"
                  className={`mb-3 rounded-ctl border-l-[3px] p-3.5 ${
                    card.options.find(o => o.id === selectedOpt && o.ok)
                      ? "border-l-verified bg-verified-soft"
                      : "border-l-ocr-uncertain bg-ocr-uncertain-soft"
                  }`}
                >
                  <p className="font-semibold text-text">
                    {card.options.find(o => o.id === selectedOpt && o.ok)
                      ? "思路辨认准确"
                      : "记住这个卡点"}
                  </p>
                  <p className="mt-1 font-serif text-ui-lg leading-relaxed text-text">{card.explain}</p>
                </div>
              ) : null}

              <div
                className={
                  embedded
                    ? "mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3"
                    : "sticky bottom-[64px] mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface pt-3.5 pb-2 md:bottom-0 md:pb-[calc(env(safe-area-inset-bottom)+8px)]"
                }
              >
                <button
                  type="button"
                  onClick={onReturnToday}
                  className="studio-v11-keycap min-h-11 rounded-pill px-4 text-ui-lg font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  先到这里
                </button>
                <PrimaryActionButton
                  disabled={!selectedOpt}
                  onClick={handleLightConfirm}
                  className="min-h-[48px] min-w-[144px]"
                >
                  {confirmed
                    ? activeDeck.length === 1
                      ? "完成这组（记 ○）"
                      : "下一张"
                    : "确认"}
                </PrimaryActionButton>
              </div>
            </div>
          ) : (
            <div className="space-y-4 py-2" data-testid="review-empty-state">
              <h2 className="inline-flex flex-wrap items-center gap-1.5 font-serif text-[20px] font-semibold text-text">
                <span>今日回温已完成，已记</span>
                <MasteryDot solid={false} />
                <span>练过。</span>
              </h2>
              <p className="text-read text-text-2">
                轻辨帮你找回了手感；要拿到独立做对标记，回到桌前独立算一道没见过的新变式。
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <PrimaryActionButton onClick={() => onLaunchDesktopVariant("math_lf1")}>
                  现在去桌前做新变式
                </PrimaryActionButton>
                <button
                  type="button"
                  onClick={() => {
                    onResetReview?.();
                    setSelection(null);
                  }}
                  className="min-h-11 rounded-pill px-3.5 text-ui-lg font-medium text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  再看一遍轻辨卡
                </button>
              </div>
            </div>
          )}
        </article>
        </div>
      ) : (
        <div className={embedded ? "" : "desk-mat"}>
        <article className="studio-v11-sheet rounded-[17px] p-6 sm:p-7">
          <h2 className="font-serif text-[21px] font-semibold text-text">欢迎回来，今天先从一小步开始。</h2>
          <p className="mt-2 mb-5 text-read text-text-2">
            距离上次已经过了 9 天，原队列有 47 道待回温。我们不会全挤在今天，选一个每天顺手的量，其余自动往后顺延。
          </p>
          <div className="mb-4">
            <p className="mb-2 text-ui-lg font-medium text-text-2">每天最多排几道？</p>
            <div role="group" aria-label="每日回温上限" className="studio-v11-lens inline-flex gap-1 rounded-pill p-1">
              {[2, 3, 5].map(cap => (
                <button
                  key={cap}
                  type="button"
                  aria-pressed={awayCap === cap}
                  onClick={() => setAwayCap(cap)}
                  className={`min-h-9 rounded-pill px-3.5 text-ui-lg font-medium ${
                    awayCap === cap ? "studio-v11-lens-active text-studio-pine font-semibold" : "text-text-2 hover:text-text"
                  }`}
                >
                  每天 {cap} 道{cap === 3 ? "（推荐）" : ""}
                </button>
              ))}
            </div>
          </div>
          <div className="studio-v16-fold mb-5 p-4 text-read text-text">
            <strong>未来 7 天安排：</strong>每天 {awayCap} 道，共排 <strong>{weekTotal}</strong> 道；其余{" "}
            <strong>{deferred}</strong> 道自动顺延到后面几天，绝不挤在今天。
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <button
              type="button"
              onClick={() => onApplyDailyCap(2)}
              className="min-h-10 rounded-pill px-3.5 text-ui-lg text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              跳过定标，先做 2 道
            </button>
            <PrimaryActionButton onClick={() => onApplyDailyCap(awayCap)}>
              按这个节奏开始
            </PrimaryActionButton>
          </div>
        </article>
        </div>
      )}
      {mode === "light" ? (
        <div className="mt-3 flex justify-end px-1">
          <button
            type="button"
            onClick={() => setMode("away7")}
            className="min-h-10 rounded-pill px-3.5 text-ui-lg font-medium text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            超过 7 天没来？调整温和回归节奏 →
          </button>
        </div>
      ) : null}
    </section>
  );
}

function extractReadablePdfText(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const raw = new TextDecoder("latin1").decode(bytes);
  const matches = raw.match(/\(([^()\\]{3,240})\)/g);
  if (!matches) return "";
  const pieces = matches
    .map(m => m.slice(1, -1).replace(/[^\x20-\x7E\u4E00-\u9FFF]/g, " ").trim())
    .filter(s => s.length >= 3 && /[A-Za-z0-9\u4E00-\u9FFF]/.test(s));
  return pieces.join("\n").slice(0, 12_000);
}

type LibraryExerciseSpec = Readonly<{
  slot: "ex14" | "ex15";
  label: string;
  heading: string;
  prompt: string;
  stackedFrac?: Readonly<{ approach: string; num: string; den: string }>;
  formulaText?: string;
  subject?: WorkbenchSubject;
  problemId?: string;
  canSendToWorkbench: boolean;
  noWorkbenchHint?: string;
}>;

type LibrarySolutionBlock = Readonly<{
  heading: string;
  steps: readonly string[];
  takeaway?: string;
}>;

function buildLibraryPackContent(doc: FreeExploreModule): {
  exercises: readonly LibraryExerciseSpec[];
  page13Solutions: readonly LibrarySolutionBlock[];
} {
  const fromWorkedExamples: LibrarySolutionBlock[] = doc.sections
    .filter(s => s.workedExample)
    .map(s => ({
      heading: s.workedExample!.label,
      steps: s.workedExample!.steps,
      takeaway: s.workedExample!.takeaway,
    }));

  if (doc.id === "mod-lf1-punctured") {
    return {
      exercises: [
        {
          slot: "ex14",
          label: "【例 1.4】",
          heading: "【例 1.4】OpenStax §2.3 · 有理分式去心约分",
          prompt: "求下列极限，写出化简步骤与结果：",
          stackedFrac: { approach: "x → 4", num: "x² − x − 12", den: "x − 4" },
          subject: "math_lf1",
          problemId: "lf1_4_3",
          canSendToWorkbench: true,
        },
        {
          slot: "ex15",
          label: "【例 1.5】",
          heading: "【例 1.5】OpenStax §2.3 · 负趋近点变式",
          prompt: "当趋近点为负值时，求下列极限并核对符号：",
          stackedFrac: { approach: "x → −2", num: "x² + 5x + 6", den: "x + 2" },
          subject: "math_lf1",
          problemId: "lf1_-2_3",
          canSendToWorkbench: true,
        },
      ],
      page13Solutions: [
        {
          heading: "【例 1.4】OpenStax §2.3 · 去心约分解答",
          steps: [
            "1. 代入 x = 4 检验分子 16 − 4 − 12 = 0、分母 4 − 4 = 0，确认为 0/0 未定式。",
            "2. 分子分解为 (x − 4)(x + 3)，回乘验证 (−4)+3 = −1、常数项 −12；在去心邻域 x ≠ 4 约去 (x − 4) 得 x + 3。",
            "3. 代入 x = 4 得极限值为 7。",
          ],
        },
        {
          heading: "【例 1.5】负趋近点变式解答",
          steps: [
            "1. 代入 x = −2 确认为 0/0 型，公共零因子为 (x + 2)。",
            "2. 分子分解为 (x + 2)(x + 3)，在 x ≠ −2 约去 (x + 2) 得 x + 3，代入 x = −2 得极限值为 1。",
          ],
        },
        ...fromWorkedExamples,
      ],
    };
  }

  if (doc.id === "mod-math-epsilon-delta") {
    return {
      exercises: [
        {
          slot: "ex14",
          label: "【例 2.38】",
          heading: "【例 2.38】OpenStax §2.5 · 可去间断点与去心极限",
          prompt: "判定 x = 4 处的间断点类型并计算极限，可送入做题台做去心约分逐行核对：",
          stackedFrac: { approach: "x → 4", num: "x² − x − 12", den: "x − 4" },
          subject: "math_lf1",
          problemId: "lf1_4_3",
          canSendToWorkbench: true,
        },
        {
          slot: "ex15",
          label: "【例 2.39】",
          heading: "【例 2.39】OpenStax §2.5 · 二次函数 ε-δ 严格证明",
          prompt: "对任意 ε > 0，用初步邻域 |x − 2| < 1 构造 δ 证明 lim(x→2) x² = 4：",
          formulaText: "∀ε > 0, ∃δ = min(1, ε/5) : 0 < |x − 2| < δ ⇒ |x² − 4| < ε",
          canSendToWorkbench: false,
          noWorkbenchHint: "纯 ε-δ 构造证明暂未接入自动判分，请先在草稿纸写出 δ 后展开第 13 页核对标准写法。",
        },
      ],
      page13Solutions: fromWorkedExamples,
    };
  }

  if (doc.id === "mod-lf2-lhopital") {
    return {
      exercises: [
        {
          slot: "ex14",
          label: "【例 4.41】",
          heading: "【例 4.41】OpenStax §4.8 · 非 0/0 洛必达误用陷阱",
          prompt: "先代入 x = 0 验型，判断能否套用洛必达法则并写出规范解答：",
          stackedFrac: { approach: "x → 0", num: "2x + 1", den: "x + 2" },
          subject: "math_lf2",
          problemId: "lf2_trap_0",
          canSendToWorkbench: true,
        },
        {
          slot: "ex15",
          label: "【例 4.42】",
          heading: "【例 4.42】OpenStax §4.8 · 二阶 0/0 有理极限（因式分解 / 洛必达双轨）",
          prompt: "确认 0/0 未定式后，规范书写化简或分子分母分别求导步骤：",
          stackedFrac: { approach: "x → 2", num: "x² + x − 6", den: "x² − x − 2" },
          subject: "math_lf2",
          problemId: "lf2_order2_0",
          canSendToWorkbench: true,
        },
      ],
      page13Solutions: [
        {
          heading: "【例 4.41】非 0/0 洛必达条件陷阱解答",
          steps: [
            "1. 代入 x = 0 得分子 2(0)+1 = 1、分母 0+2 = 2 ≠ 0，属于非未定式，禁止上下求导！",
            "2. 直接由商法则代入得极限值为 1/2（若误套洛必达会错算成 2/1 = 2）。",
          ],
        },
        {
          heading: "【例 4.42】二阶 0/0 极限双轨解答",
          steps: [
            "1. 代入 x = 2 确认分子 4+2−6 = 0、分母 4−2−2 = 0，确认为 0/0 型。",
            "2. 方法 A（去心约分）：(x−2)(x+3)/[(x−2)(x+1)] = (x+3)/(x+1) → 5/3。",
            "3. 方法 B（洛必达）：lim(x→2) (2x+1)/(2x−1) = (4+1)/(4−1) = 5/3。",
          ],
        },
        ...fromWorkedExamples,
      ],
    };
  }

  if (doc.id === "mod-lf3-radical") {
    return {
      exercises: [
        {
          slot: "ex14",
          label: "【例 2.19】",
          heading: "【例 2.19】OpenStax §2.3 · 根式共轭有理化基准题",
          prompt: "分子分母同乘共轭因式 (√(x + 4) + 2)，求下列 0/0 极限：",
          stackedFrac: { approach: "x → 0", num: "√(x + 4) − 2", den: "x" },
          subject: "math_lf3",
          problemId: "lf3_rad_0",
          canSendToWorkbench: true,
        },
        {
          slot: "ex15",
          label: "【例 2.20】",
          heading: "【例 2.20】OpenStax §2.3 · 含系数根式共轭（防丢系数 2）",
          prompt: "注意平方差展开后保留根号内系数 2，且分母同步补乘共轭因式：",
          stackedFrac: { approach: "x → 0", num: "√(2x + 4) − 2", den: "x" },
          subject: "math_lf3",
          problemId: "lf3_rad_1",
          canSendToWorkbench: true,
        },
      ],
      page13Solutions: [
        {
          heading: "【例 2.19】根式共轭有理化解答",
          steps: [
            "1. 代入 x = 0 得 (2 − 2)/0，确认为 0/0 型。",
            "2. 上下同乘 (√(x + 4) + 2)，分子化为 (x + 4) − 4 = x，在 x ≠ 0 约去 x 得 1 / (√(x + 4) + 2)。",
            "3. 代入 x = 0 得 1 / (2 + 2) = 1/4。",
          ],
        },
        {
          heading: "【例 2.20】含系数根式共轭解答",
          steps: [
            "1. 上下同乘 (√(2x + 4) + 2)，分子化为 (2x + 4) − 4 = 2x（务必保留系数 2）。",
            "2. 约去 x 得 2 / (√(2x + 4) + 2)，代入 x = 0 得 2/4 = 1/2。",
          ],
        },
        ...fromWorkedExamples,
      ],
    };
  }

  if (doc.id === "mod-408-tlb") {
    return {
      exercises: [
        {
          slot: "ex14",
          label: "【例 1.4】",
          heading: "【例 1.4】OSTEP Ch.19 · 两级页表与快表 LRU",
          prompt: "已知 2 项容量 LRU 快表初始为空，逐拍判定下列虚页访问序列的访存结果：",
          formulaText: "访存序列：VPN 3 → VPN 3 → VPN 7（页表已映射 VPN 3）",
          subject: "cs408_pages",
          problemId: "cs408_pages_v1",
          canSendToWorkbench: true,
        },
        {
          slot: "ex15",
          label: "【例 1.5】",
          heading: "【例 1.5】OSTEP §19.2 · 快表满槽 LRU 刷新与淘汰",
          prompt: "在 2 槽 LRU 快表中，Hit 会刷新最近使用顺序；逐拍追踪下一组虚页访问流：",
          formulaText: "核对要点：首访已映射页必走 walk + TLB_Insert；Hit 刷新 LRU 序",
          subject: "cs408_pages",
          problemId: "cs408_pages_1",
          canSendToWorkbench: true,
        },
      ],
      page13Solutions: [
        {
          heading: "【例 1.4】OSTEP Figure 19.1 · 快表初始为空三拍解答",
          steps: [
            "1. 首次访存 VPN 3：页表有效位为 1，但快表初始为空 → 结果为 walk（查主存页表并回填 TLB=[3]），不是 hit。",
            "2. 再次访存 VPN 3：已在快表中 → 结果为 hit（免查页表，刷新最近访问序）。",
            "3. 访存未映射页 VPN 7：快表未命中且页表有效位为 0 → 结果为 page_fault（触发缺页中断调页）。",
          ],
          takeaway: "页表有效（不缺页）≠ 快表命中；空快表首次访问任何已映射虚页都必先 walk 再回填。",
        },
        ...fromWorkedExamples,
      ],
    };
  }

  if (doc.id === "mod-408-tcp") {
    return {
      exercises: [
        {
          slot: "ex14",
          label: "【例 1.4】",
          heading: "【例 1.4】RFC 5681 · TCP Reno 快恢复轨迹追踪",
          prompt: "已知 TCP Reno 初始 cwnd 与 ssthresh，逐拍追踪收到 3×DupACK 与超时 RTO 后的窗口变化：",
          formulaText: "事件流：慢启动增长 → 3×DupACK 快恢复 → RTO 超时重传",
          subject: "cs408_tcp",
          problemId: "cs408_tcp_0",
          canSendToWorkbench: true,
        },
        {
          slot: "ex15",
          label: "【例 1.5】",
          heading: "【例 1.5】RFC 6582 · 拥塞避免与 NewReno 状态转折",
          prompt: "区分 cwnd < ssthresh（慢启动翻倍）与 cwnd ≥ ssthresh（线性 +1），追踪变式轨迹：",
          formulaText: "3×DupACK 进快恢复（不归 1）；仅超时 RTO 将 cwnd 置为 1·SMSS",
          subject: "cs408_tcp",
          problemId: "cs408_tcp_1",
          canSendToWorkbench: true,
        },
      ],
      page13Solutions: [
        {
          heading: "【例 1.4】RFC 5681/6582 · TCP 拥塞控制核心方程解答",
          steps: [
            "1. 慢启动（cwnd < ssthresh）：每 RTT 翻倍增长；到达 ssthresh 后进入拥塞避免，每 RTT 线性 +1 SMSS。",
            "2. 收到 3×DupACK：ssthresh = max(floor(FlightSize/2), 2·SMSS)，进入快恢复（cwnd = ssthresh + 3·SMSS，退出收 Full ACK 后 cwnd = ssthresh）。",
            "3. 发生超时 RTO：ssthresh = max(floor(FlightSize/2), 2·SMSS)，cwnd 直接重置为 1·SMSS 退回慢启动。",
          ],
          takeaway: "3×DupACK 与 RTO 的本质分水岭：前者快恢复不断流，后者 cwnd 强制清回 1。",
        },
        ...fromWorkedExamples,
      ],
    };
  }

  // mod-408-stack or any custom module
  return {
    exercises: [
      {
        slot: "ex14",
        label: "【例 3.1】",
        heading: `【例 3.1】${doc.syllabusCode ?? doc.courseLabel} · 顺序栈指针约定与溢出判定`,
        prompt: "约定 top 初值为 −1、容量为 capacity，判定栈空/栈满条件与 Push/Pop 指针更新顺序：",
        formulaText: "Push: top >= capacity - 1 ? OVERFLOW : data[++top] = x",
        canSendToWorkbench: doc.hasMatchingPractice !== false,
        subject: doc.linkedSubject,
        problemId: doc.linkedProblemId,
        noWorkbenchHint: "408.stack.v1 顺序栈卡带暂未接入做题台自动逐拍判分，请先手推后展开第 13 页核对标准推导。",
      },
      {
        slot: "ex15",
        label: "【例 3.2】",
        heading: "【例 3.2】408.stack.v1 · 候选出栈序列可行性判定",
        prompt: "进栈顺序为 [1, 2, 3, 4]，判断候选出栈序列 [4, 2, 3, 1] 是否可行并定位首个冲突下标（0-based）：",
        formulaText: "进栈 [1, 2, 3, 4] → 候选出栈 [4, 2, 3, 1]（核对 4 出栈后的栈顶约束）",
        canSendToWorkbench: doc.hasMatchingPractice !== false,
        subject: doc.linkedSubject,
        problemId: doc.linkedProblemId,
        noWorkbenchHint: "请用辅助栈模拟或大数后小数逆序口诀自检，再展开第 13 页核对首个冲突下标。",
      },
    ],
    page13Solutions:
      fromWorkedExamples.length > 0
        ? fromWorkedExamples
        : [
            {
              heading: `${doc.title} · 本节要点解析`,
              steps: [doc.starterNote],
            },
          ],
  };
}

/**
 * Library Pack Surface (Conclusion #5/#8/#11 + V14 User Material Upload & Grounding + V17 Chapter Fidelity):
 * Pure reading has 0 primary buttons; crop reveals 1 primary button;
 * Exercises and Page 13 veiled answers dynamically track the active course & textbook chapter.
 */
export function LibraryPackSurface({
  focusedCourse = "math",
  initialPage = 12,
  uploadedMaterials = [],
  onAddMaterial,
  onToggleMaterial,
  onDeleteMaterial,
  onSendToWorkbench,
}: {
  focusedCourse?: FocusedCourseId;
  initialPage?: 12 | 13;
  uploadedMaterials?: readonly StudioUploadedMaterial[];
  onAddMaterial?: (title: string, rawText: string, kind: "text" | "markdown" | "pdf_text") => void;
  onToggleMaterial?: (id: string) => void;
  onDeleteMaterial?: (id: string) => void;
  onSendToWorkbench: (options: {
    subject?: WorkbenchSubject;
    problemId: string;
    spoilerRevealed: boolean;
    page: 12 | 13;
    exerciseLabel: string;
  }) => void;
}) {
  const [page, setPage] = useState<12 | 13>(initialPage);
  const [croppedEx, setCroppedEx] = useState<"ex14" | "ex15" | null>(null);
  const [spoilerRevealed, setSpoilerRevealed] = useState(false);
  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [docListOpen, setDocListOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteBody, setPasteBody] = useState("");
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const is408 = focusedCourse === "cs408";
  const courseDocs = FREE_EXPLORE_MODULES.filter(
    m => (m.courseId ?? courseForSubject(m.linkedSubject)) === focusedCourse,
  );
  const [selectedDocId, setSelectedDocId] = useState<string>(courseDocs[0]?.id ?? FREE_EXPLORE_MODULES[0]!.id);
  const activeDoc = courseDocs.find(d => d.id === selectedDocId) ?? courseDocs[0] ?? FREE_EXPLORE_MODULES[0]!;
  const packContent = buildLibraryPackContent(activeDoc);
  const enabledCount = uploadedMaterials.filter(m => m.enabled).length;

  useEffect(() => {
    setCroppedEx(null);
    setSpoilerRevealed(false);
  }, [activeDoc.id, focusedCourse]);

  async function handleFileUpload(file: File | undefined) {
    if (!file || !onAddMaterial) return;
    setUploadMessage(null);
    const name = file.name.replace(/\.(md|txt|pdf)$/i, "") || "本课参考资料";
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith(".pdf")) {
        const buf = await file.arrayBuffer();
        const extracted = extractReadablePdfText(buf);
        if (extracted.trim().length < 16) {
          setUploadMessage("扫描图片型 PDF 暂无法直接提取文字，请改用 .md / .txt，或把讲义重点粘贴到下方文本框。");
          return;
        }
        onAddMaterial(name, extracted, "pdf_text");
        setUploadMessage(`已导入《${name}》文本并开启参考`);
        return;
      }
      const text = await file.text();
      if (!text.trim()) {
        setUploadMessage("文件内容为空，请换一份资料或直接粘贴正文。");
        return;
      }
      onAddMaterial(name, text, lower.endsWith(".md") ? "markdown" : "text");
      setUploadMessage(`已导入《${name}》，提问与划词解释会自动参考`);
    } catch {
      setUploadMessage("暂时无法读取该文件，请直接粘贴文字到下方。");
    }
  }

  function handlePasteSubmit(e: FormEvent) {
    e.preventDefault();
    if (!onAddMaterial) return;
    const cleanBody = pasteBody.trim();
    if (!cleanBody) return;
    const cleanTitle = pasteTitle.trim() || (is408 ? "408 讲义摘录" : "高数讲义摘录");
    onAddMaterial(cleanTitle, cleanBody, "text");
    setPasteTitle("");
    setPasteBody("");
    setUploadMessage(`已收进《${cleanTitle}》，提问与划词解释会自动参考`);
  }

  return (
    <section
      data-testid="library-pack-surface"
      aria-label="资料与编包"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[288px_minmax(0,1fr)] lg:gap-5"
    >
      <div className="min-w-0 space-y-3">
        {/* Compact mobile top page switcher: frosted recessed pill track */}
        <div
          role="group"
          aria-label="讲义切页"
          className="studio-v11-lens grid min-w-0 grid-cols-2 gap-1 rounded-pill p-1 lg:hidden"
        >
          <button
            type="button"
            aria-pressed={page === 12}
            onClick={() => setPage(12)}
            className={`min-h-10 min-w-0 truncate rounded-pill px-3 text-ui font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
              page === 12 ? "studio-v11-lens-active text-text" : "text-text-2 hover:text-text"
            }`}
          >
            第 12 页 · 例题
          </button>
          <button
            type="button"
            aria-pressed={page === 13}
            onClick={() => setPage(13)}
            className={`min-h-10 min-w-0 truncate rounded-pill px-3 text-ui font-medium focus-visible:outline-2 focus-visible:outline-focus-ring ${
              page === 13 ? "studio-v11-lens-active text-text" : "text-text-2 hover:text-text"
            }`}
          >
            第 13 页 · 隐藏答案
          </button>
        </div>

        {/* Borderless V10.8 Editorial Index Rail (Zero boxed sidebar stack!) */}
        <aside className="hidden space-y-4 px-1 pt-2 lg:block">
          <div>
            <p className="text-[11px] font-medium text-studio-pine">
              {is408 ? "真实公开教材 · OSTEP & RFC & 408.stack" : "真实公开教材 · OpenStax Vol.1 & 数一大纲"}
            </p>
            <strong className="mt-1 block font-serif text-[18px] font-semibold text-text">
              {is408 ? "408 核心课程标准资料册" : "考研高数公开经典讲义册"}
            </strong>
            <p className="mt-1 text-cap leading-relaxed text-text-2">
              共收录 {courseDocs.length} 份完整章节资料，已自动接入「精学」与 AI 伴学出处引用。
            </p>
          </div>
          <details
            open={docListOpen}
            onToggle={e => setDocListOpen(e.currentTarget.open)}
            className="studio-v16-fold px-3.5 py-2.5"
          >
            <summary className="cursor-pointer list-none text-cap font-semibold text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
              <span className="block truncate">当前：{activeDoc.syllabusCode ?? activeDoc.title}</span>
              <span className="mt-0.5 block text-[11px] font-medium text-text-2">
                切换本课真实教材（共 {courseDocs.length} 份） ▾
              </span>
            </summary>
            {docListOpen ? (
              <div className="mt-2 space-y-1 border-t border-line pt-2">
                {courseDocs.map(doc => {
                  const current = doc.id === activeDoc.id;
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => {
                        setSelectedDocId(doc.id);
                        setPage(12);
                        setDocListOpen(false);
                      }}
                      className={`block w-full rounded-ctl px-2.5 py-1.5 text-left text-cap ${
                        current
                          ? "bg-surface font-semibold text-studio-pine shadow-card"
                          : "text-text-2 hover:bg-surface/70 hover:text-text"
                      }`}
                    >
                      <span className="block truncate">{doc.syllabusCode ?? doc.courseLabel}</span>
                      <span className="block truncate text-[11px] text-text-2">{doc.title}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </details>
          <div className="space-y-1.5 border-t border-line pt-3">
            <button
              type="button"
              aria-pressed={page === 12}
              onClick={() => setPage(12)}
              className={`min-h-10 w-full rounded-pill px-3.5 text-left text-ui font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-focus-ring ${
                page === 12 ? "studio-v11-keycap text-studio-pine font-semibold" : "text-text-2 hover:bg-studio-well hover:text-text"
              }`}
            >
              第 12 页 · 章节正文与真例题
            </button>
            <button
              type="button"
              aria-pressed={page === 13}
              onClick={() => setPage(13)}
              className={`min-h-10 w-full rounded-pill px-3.5 text-left text-ui font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-focus-ring ${
                page === 13 ? "studio-v11-keycap text-studio-pine font-semibold" : "text-text-2 hover:bg-studio-well hover:text-text"
              }`}
            >
              第 13 页 · 参考答案（已隐藏）
            </button>
          </div>
        </aside>

        {/* V14 Course Material Uploader: Borderless Warm Vellum Fold */}
        {onAddMaterial ? (
          <details
            data-testid="course-material-uploader"
            open={uploadPanelOpen}
            onToggle={e => setUploadPanelOpen(e.currentTarget.open)}
            className="studio-v16-fold px-4 py-3"
          >
            <summary
              data-testid="course-material-uploader-summary"
              className="flex cursor-pointer list-none items-center justify-between gap-2 text-ui font-semibold text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <FileText size={14} aria-hidden="true" className="shrink-0 text-studio-pine" />
                <span className="truncate">本课参考资料 ({enabledCount}/{uploadedMaterials.length})</span>
              </span>
              <span className="shrink-0 text-cap font-medium text-studio-pine">
                {uploadPanelOpen ? "收起" : "上传 / 管理 ▾"}
              </span>
            </summary>

            {uploadPanelOpen ? (
              <div className="mt-3 space-y-3 border-t border-line pt-3">
                <p className="text-cap leading-relaxed text-text-2">
                  勾选启用后，本课「随页问」「四维解释卡」和「日常 Agent」会自动对照你上传的讲义并标出出处。
                </p>

                <label className="flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-ctl border border-dashed border-studio-pine-border bg-surface px-3 text-cap font-medium text-studio-pine hover:bg-studio-pine-soft">
                  <Upload size={13} aria-hidden="true" />
                  <span>导入 .md / .txt / 文本 .pdf</span>
                  <input
                    ref={fileInputRef}
                    data-testid="material-file-input"
                    type="file"
                    accept=".md,.txt,.pdf,text/plain,text/markdown,application/pdf"
                    className="sr-only"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      void handleFileUpload(file);
                    }}
                  />
                </label>

                <form onSubmit={handlePasteSubmit} className="space-y-2 rounded-ctl border border-line bg-surface p-2.5">
                  <input
                    type="text"
                    data-testid="material-title-input"
                    value={pasteTitle}
                    onChange={e => setPasteTitle(e.target.value)}
                    placeholder={is408 ? "资料标题（如：408 操作系统讲义）" : "资料标题（如：张宇高数第 1 章）"}
                    aria-label="参考资料标题"
                    className="min-h-8 w-full rounded-md border border-line bg-studio-paper px-2.5 text-cap text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <textarea
                    rows={3}
                    data-testid="material-body-input"
                    value={pasteBody}
                    onChange={e => setPasteBody(e.target.value)}
                    placeholder="直接粘贴讲义段落、定理、例题笔记或课堂重点…"
                    aria-label="参考资料正文"
                    className="w-full resize-y rounded-md border border-line bg-studio-paper p-2 text-cap leading-relaxed text-text placeholder:text-text-3 focus-visible:outline-2 focus-visible:outline-focus-ring"
                  />
                  <button
                    type="submit"
                    data-testid="material-save-btn"
                    disabled={!pasteBody.trim()}
                    className="min-h-8 w-full rounded-md bg-studio-pine px-3 text-cap font-medium text-studio-on-pine disabled:bg-studio-well disabled:text-text-2"
                  >
                    加入本课参考
                  </button>
                </form>

                {uploadMessage ? (
                  <p role="status" className="text-cap font-medium text-studio-pine">
                    {uploadMessage}
                  </p>
                ) : null}

                {uploadedMaterials.length > 0 ? (
                  <ul className="space-y-1.5">
                    {uploadedMaterials.map(mat => (
                      <li
                        key={mat.id}
                        data-testid={`uploaded-material-${mat.id}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-line bg-surface px-2.5 py-1.5"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-cap text-text">
                          <input
                            type="checkbox"
                            checked={mat.enabled}
                            onChange={() => onToggleMaterial?.(mat.id)}
                            className="size-3.5 shrink-0 accent-studio-pine"
                          />
                          <span className="truncate font-medium">{mat.title}</span>
                          <span className="shrink-0 text-text-3">({mat.chunks.length} 段)</span>
                        </label>
                        {onDeleteMaterial ? (
                          <button
                            type="button"
                            aria-label={`删除资料：${mat.title}`}
                            onClick={() => onDeleteMaterial(mat.id)}
                            className="rounded p-1 text-text-3 hover:bg-studio-well hover:text-text"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-cap text-text-3">还没上传自定义讲义，导入后会保存在本机。</p>
                )}
              </div>
            ) : null}
          </details>
        ) : null}
      </div>

      <div className="desk-mat min-w-0">
      <article
        data-studio-selectable="library"
        className="studio-v11-sheet min-w-0 min-h-[440px] rounded-[17px] p-5 sm:px-9 sm:py-8"
      >
        {page === 12 ? (
          <div className="space-y-6">
            <header className="studio-v16-chapter-rule flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-cap font-medium text-studio-pine">
                  {activeDoc.sourceCitation ?? activeDoc.courseLabel}
                </p>
                <h1 className="mt-1 font-serif text-[21px] font-semibold leading-snug text-text sm:text-[24px]">
                  {activeDoc.title}
                </h1>
              </div>
              <VerificationBadge verified />
            </header>

            <div className="border-l-2 border-l-studio-pine pl-4 py-0.5 font-serif text-read leading-[1.82] text-text-2">
              <strong className="font-semibold text-text">原典核心摘要：</strong>
              {activeDoc.sections[0]?.theoremBox?.statement ?? activeDoc.sections[0]?.paragraphs[0] ?? activeDoc.subtitle}
            </div>

            {activeDoc.sections[0]?.codeBlock ? (
              <div className="studio-v16-fold overflow-x-auto px-5 py-4">
                <p className="mb-1.5 text-cap font-semibold text-text-2">{activeDoc.sections[0].codeBlock.title}</p>
                <pre className="font-mono text-[12.5px] leading-[1.68] text-text">{activeDoc.sections[0].codeBlock.code}</pre>
              </div>
            ) : null}

            {packContent.exercises.map((ex, idx) => {
              const isCropped = croppedEx === ex.slot;
              return (
                <div
                  key={`${activeDoc.id}-${ex.slot}`}
                  className={`border-t border-line pt-6 ${
                    isCropped ? "studio-v16-fold border-t-0 border-l-2 border-l-studio-pine p-5" : ""
                  }`}
                >
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className={`min-w-0 text-ui-lg font-medium ${isCropped ? "text-studio-pine" : "text-text-2"}`}>
                      {isCropped ? `${ex.label}已框选 · 答案隔离` : ex.heading}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCroppedEx(c => (c === ex.slot ? null : ex.slot))}
                      className="studio-v11-keycap inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-pill px-3.5 text-ui font-medium text-text hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      {isCropped ? "取消框选" : `框选${ex.label}`}
                    </button>
                  </div>
                  <p className="font-serif text-[16px] font-medium leading-relaxed text-text">{ex.prompt}</p>
                  <div className="studio-v16-fold mt-3 overflow-x-auto px-5 py-3.5 font-[family-name:var(--font-math)] text-[19px] text-text">
                    {ex.stackedFrac ? (
                      <div className="inline-flex items-center gap-2.5 whitespace-nowrap">
                        <span className="inline-flex flex-col items-center leading-tight">
                          <span>lim</span>
                          <span className="text-[13px] text-text-2">{ex.stackedFrac.approach}</span>
                        </span>
                        <span className="inline-flex flex-col items-center leading-tight">
                          <span className="border-b-[1.5px] border-ink px-2 pb-0.5">{ex.stackedFrac.num}</span>
                          <span className="px-2 pt-0.5">{ex.stackedFrac.den}</span>
                        </span>
                      </div>
                    ) : (
                      <span className="font-mono text-read">{ex.formulaText}</span>
                    )}
                  </div>
                  {isCropped ? (
                    ex.canSendToWorkbench && ex.problemId ? (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
                        <span className="text-ui-lg text-text-2">做完可一键回到第 12 页原位置</span>
                        <PrimaryActionButton
                          className="w-full sm:w-auto"
                          onClick={() =>
                            onSendToWorkbench({
                              subject: ex.subject,
                              problemId: ex.problemId!,
                              spoilerRevealed,
                              page: 12,
                              exerciseLabel: ex.label,
                            })
                          }
                        >
                          送入做题台
                        </PrimaryActionButton>
                      </div>
                    ) : (
                      <p className="mt-3 border-l-2 border-l-studio-pine pl-3.5 py-0.5 text-ui text-text-2">
                        {ex.noWorkbenchHint ?? "本例暂未接入做题台自动判分，可先在草稿纸自推后切第 13 页核对。"}
                      </p>
                    )
                  ) : null}
                  {idx === packContent.exercises.length - 1 ? (
                    <p className="mt-3 text-ui text-text-3">本页两道例题的参考解答均位于第 13 页，做题前默认遮罩。</p>
                  ) : null}
                </div>
              );
            })}

            {spoilerRevealed ? (
              <p className="border-l-2 border-l-ocr-uncertain pl-4 py-1 text-ui-lg text-ocr-uncertain">
                提示：你刚才已经展开过第 13 页答案，这道题送入做题台后本次最多记 ○。
              </p>
            ) : null}
          </div>
        ) : (
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <span className="text-ui-lg font-medium text-text-2">
                第 13 页 · 参考解析页（{activeDoc.syllabusCode ?? activeDoc.title}）
              </span>
            </div>
            {!spoilerRevealed ? (
              <div className="studio-v16-fold px-6 py-8 text-center">
                <p className="mb-4 font-serif text-read text-text-2">
                  这页包含《{activeDoc.title}》的参考答案与完整推导。打开后会提前记一笔查看记录，本页关联题目本次最多记 ○（练过）。
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setPage(12)}
                    className="studio-v11-keycap inline-flex min-h-10 items-center rounded-pill px-5 text-ui-lg font-medium text-text hover:text-studio-pine"
                  >
                    先做题，不看解答
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpoilerRevealed(true)}
                    className="min-h-10 rounded-pill px-3.5 text-ui-lg text-text-2 hover:bg-studio-well hover:text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
                  >
                    我知道了，展开查看
                  </button>
                </div>
              </div>
            ) : (
              <div data-testid="library-page13-solutions" className="space-y-4">
                {packContent.page13Solutions.map(sol => (
                  <div key={sol.heading} className="studio-v16-fold space-y-2 p-5">
                    <h2 className="text-ui-lg font-semibold text-studio-pine">{sol.heading}</h2>
                    <ol className="space-y-1.5 font-serif text-read leading-[1.78] text-text">
                      {sol.steps.map((st, idx) => (
                        <li key={idx}>{st}</li>
                      ))}
                    </ol>
                    {sol.takeaway ? (
                      <p className="border-l-2 border-l-studio-pine/60 pl-3 pt-0.5 text-ui leading-relaxed text-text-2">
                        <strong className="font-semibold text-text">要点提炼：</strong>
                        {sol.takeaway}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </article>
      </div>
    </section>
  );
}
