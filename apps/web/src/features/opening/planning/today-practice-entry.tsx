"use client";

import { ArrowUpRight, Camera, Cpu, Plus } from "lucide-react";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";

const CARD_CLS =
  "group relative flex min-h-0 flex-col justify-between overflow-hidden rounded-card border border-line bg-surface p-4 shadow-card transition-[transform,opacity] duration-150 ease-out-strong sm:min-h-[164px] can-hover:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-focus-ring";

/**
 * Tactile 3-Card STEM Visual Action Stage on Today:
 * - Absorbs ThetaWave's <0.5s visual action recognition while preserving semantic `<TransitionLink>` keyboard focus,
 *   concise `aria-labelledby` screen-reader naming, and compact mobile height so custom courses & 48h review stay visible.
 */
export function TodayPracticeEntry() {
  const { locale } = useOpeningLocale();
  const isEn = locale === "en";

  return (
    <section
      aria-label={isEn ? "Closed-book verification lab & quick actions" : "专项闭卷排错演武台与快捷建课"}
      data-testid="today-practice-entry"
      className="space-y-3 group-data-[focus=true]/workspace:hidden"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
        <h2 className="font-serif text-base font-semibold tracking-tight text-text">
          {isEn ? "Where should we pinpoint your blind spots today?" : "今天从哪一步开始排雷？"}
        </h2>
        <span className="text-xs text-text-3">
          {isEn ? "Zero answer-key peeking · Deterministic step grading" : "无答案盲认草稿 · 符号与内存沙盒逐行判分"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link href="/opening/practice" data-testid="today-hero-card-math" aria-labelledby="today-card-title-math" className={CARD_CLS}>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span id="today-card-title-math" className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                <Camera size={15} aria-hidden="true" className="shrink-0 text-studio-pine" />
                <span>{isEn ? "Blind Handwritten Check" : "拍草稿精批 · 手写盲认"}</span>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5" />
            </div>
            <p className="text-xs leading-5 text-text-2">
              {isEn
                ? "Physically hides the answer key first so AI never rationalizes your broken Calculus/Linear Algebra step."
                : "先遮住标准答案盲认字迹，绝不顺着答案圆谎，专抓高数与线代首个断链步。"}
            </p>
          </div>
          <div aria-hidden="true" className="mt-3 hidden rounded-md bg-surface-2/85 px-3 py-2 font-mono text-[11px] leading-4 tabular-nums sm:block">
            <div className="flex items-center justify-between text-text-2">
              <span>1. u = 1/x, du = -dx/x²</span>
              <span className="text-verified">✓</span>
            </div>
            <div className="mt-1 flex items-center justify-between rounded bg-vermilion-soft px-1.5 py-0.5 font-semibold text-vermilion">
              <span>{isEn ? "2. bounds kept [1, R]" : "2. 积分限漏换 [1, R]"}</span>
              <span>{isEn ? "Root break" : "首错步"}</span>
            </div>
          </div>
        </Link>

        <Link href="/opening/practice?discipline=cs408" data-testid="today-hero-card-cs408" aria-labelledby="today-card-title-cs408" className={CARD_CLS}>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span id="today-card-title-cs408" className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                <Cpu size={15} aria-hidden="true" className="shrink-0 text-studio-pine" />
                <span>{isEn ? "CS 408 Memory & TCP Lab" : "408 页表与计网沙盒"}</span>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5" />
            </div>
            <p className="text-xs leading-5 text-text-2">
              {isEn
                ? "Step-accurate TLB replacement, page-fault frames, C pointers, and TCP congestion window traces."
                : "二级页表缺页置换、C 指针内存步进与 TCP 拥塞窗口逐拍确定性判分。"}
            </p>
          </div>
          <div aria-hidden="true" className="mt-3 hidden items-center justify-between gap-2 rounded-md bg-surface-2/85 px-3 py-2 font-mono text-[11px] tabular-nums sm:flex">
            <div className="space-y-0.5 text-text-2">
              <div>TLB [P2 | P5] → Miss</div>
              <div className="font-semibold text-studio-pine">cwnd 8 → ssthresh 4</div>
            </div>
            <svg width="34" height="24" viewBox="0 0 34 24" fill="none" className="shrink-0 text-studio-pine">
              <path d="M2 19L10 11L18 3L22 15L32 9" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="18" cy="3" r="2.2" className="fill-vermilion" />
            </svg>
          </div>
        </Link>

        <Link href="/opening/courses/new" data-testid="today-hero-card-course" aria-labelledby="today-card-title-course" className={CARD_CLS}>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span id="today-card-title-course" className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                <Plus size={15} aria-hidden="true" className="shrink-0 text-studio-pine" />
                <span>{isEn ? "Build Course & 48h Retest" : "导入讲义建课 · 48h 夺章"}</span>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5" />
            </div>
            <p className="text-xs leading-5 text-text-2">
              {isEn
                ? "Seal exam answers against spoilers; assisted passes earn ○ today and promote to ● after a 48h blind variant."
                : "真题解析默认毛玻璃防剧透；当天看提示做通记 ○，48 小时后换题独立过关升实心章 ●。"}
            </p>
          </div>
          <div aria-hidden="true" className="mt-3 hidden items-center justify-between rounded-md bg-surface-2/85 px-3 py-2 text-[11px] font-medium tabular-nums sm:flex">
            <span className="text-text-2">{isEn ? "Assisted ○" : "看提示做通 ○"}</span>
            <span className="text-text-3">── 48h ──▶</span>
            <span className="rounded bg-verified-soft px-1.5 py-0.5 font-semibold text-verified">
              {isEn ? "Sealed ●" : "独立封章 ●"}
            </span>
          </div>
        </Link>
      </div>
    </section>
  );
}
