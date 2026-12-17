"use client";

import { ArrowUpRight, Camera, Cpu, Plus } from "lucide-react";
import { useOpeningLocale } from "../opening-copy";
import { TransitionLink as Link } from "../v3/motion/view-transition";

export function TodayPracticeEntry() {
  const { locale } = useOpeningLocale();
  const isEn = locale === "en";
  const cards = [
    {
      id: "math",
      href: "/opening/practice",
      Icon: Camera,
      title: isEn ? "Blind Handwritten Check" : "拍手写草稿盲批",
      desc: isEn
        ? "Hides the answer key first so AI never rationalizes your broken Calculus or Linear Algebra step."
        : "先遮住标准答案盲认字迹，绝不顺着答案圆谎，专抓高数与线代首个断链步。",
      chipA: "1. u = 1/x, du = -dx/x² ✓",
      chipB: isEn ? "2. bounds kept [1, R] · Root break" : "2. 积分限漏换 [1, R] · 首错步",
      chipBTone: "bg-vermilion-soft text-vermilion",
    },
    {
      id: "cs408",
      href: "/opening/practice?discipline=cs408",
      Icon: Cpu,
      title: isEn ? "CS 408 Memory & TCP Lab" : "408 页表与计网沙盒",
      desc: isEn
        ? "Step-accurate TLB replacement, page-fault frames, C pointers, and TCP congestion window traces."
        : "二级页表缺页置换、C 指针内存步进与 TCP 拥塞窗口逐拍确定性判分。",
      chipA: "TLB [P2 | P5] → Miss",
      chipB: "cwnd 8 → ssthresh 4",
      chipBTone: "bg-studio-pine-soft text-studio-pine",
    },
    {
      id: "course",
      href: "/opening/courses/new",
      Icon: Plus,
      title: isEn ? "1-Step Handout Course" : "一步导入讲义建课",
      desc: isEn
        ? "Paste lecture notes to auto-create your course & jump straight into spoiler-free active study."
        : "贴入讲义一键建课直达学习；看提示做通记 ○，48 小时换题独立过关升实心章 ●。",
      chipA: isEn ? "Assisted ○ ── 48h ──▶" : "看提示做通 ○ ── 48h ──▶",
      chipB: isEn ? "Sealed ●" : "独立封章 ●",
      chipBTone: "bg-verified-soft text-verified",
    },
  ] as const;

  return (
    <section
      aria-label={isEn ? "Closed-book verification lab & quick actions" : "专项闭卷演武台与快捷建课"}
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
        {cards.map(({ id, href, Icon, title, desc, chipA, chipB, chipBTone }) => (
          <Link
            key={id}
            href={href}
            data-testid={`today-hero-card-${id}`}
            aria-labelledby={`today-card-title-${id}`}
            className="group relative flex min-h-0 flex-col justify-between overflow-hidden rounded-card border border-line bg-surface p-4 shadow-card transition-[transform,opacity] duration-150 ease-out-strong sm:min-h-[156px] can-hover:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span id={`today-card-title-${id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                  <Icon size={15} aria-hidden="true" className="shrink-0 text-studio-pine" />
                  <span>{title}</span>
                </span>
                <ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-text-3 transition-transform duration-150 ease-out-strong can-hover:group-hover:translate-x-0.5 can-hover:group-hover:-translate-y-0.5" />
              </div>
              <p className="text-xs leading-5 text-text-2">{desc}</p>
            </div>
            <div aria-hidden="true" className="mt-3 hidden space-y-1 rounded-md bg-surface-2/85 px-3 py-2 font-mono text-[11px] leading-4 tabular-nums sm:block">
              <div className="text-text-2">{chipA}</div>
              <div className={`inline-block rounded px-1.5 py-0.5 font-semibold ${chipBTone}`}>{chipB}</div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
