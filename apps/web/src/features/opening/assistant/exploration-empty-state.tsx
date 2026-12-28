"use client";

import { ArrowUpRight, BookOpenCheck, Layers, MessageSquareText, Sparkles, Upload } from "lucide-react";
import { useOpeningLocale, type OpeningLocale } from "../opening-copy";

// A ruled surface, as in the study desk sketch. Static paths keep typing cheap.
const surface = Array.from({ length: 19 }, (_, i) => {
  const t = i / 18;
  const y = 69 - 28 * Math.sin(t * 5.45);
  return `M${18 + 194 * t} ${y.toFixed(2)}c23 -29 36 63 77 11`;
});
const contours = Array.from({ length: 11 }, (_, i) => {
  const u = i / 10, v = 1 - u;
  const x = 18 + 69 * u * v * v + 177 * v * u * u + 77 * u ** 3;
  const y = 69 - 87 * u * v * v + 189 * v * u * u + 11 * u ** 3;
  return Array.from({ length: 50 }, (_, j) => {
    const t = j / 49;
    return `${j ? "L" : "M"}${(x + 194 * t).toFixed(2)} ${(y - 28 * Math.sin(t * 5.45)).toFixed(2)}`;
  }).join("");
});
const illustration = (
  <svg aria-hidden="true" viewBox="0 0 306 146" fill="none" className="w-[32%] max-w-56 shrink-0 text-studio-pine">
    <g transform="rotate(-9 150 70)" stroke="currentColor" strokeWidth="1.1">
      <path d={surface.join("")} opacity=".8" />
      <path d={contours.join("")} opacity=".55" />
    </g>
    <g className="text-vermilion">
      <path d="M60 115Q137 -10 257 49" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3 4" />
      <circle cx="151" cy="40" r="4" fill="currentColor" />
      <circle cx="254" cy="48" r="3" fill="currentColor" />
    </g>
  </svg>
);

type Starter = {
  id: string;
  title: string;
  icon: typeof MessageSquareText;
  onClick: () => void;
};

const EMPTY_STATE_COPY: Record<
  OpeningLocale,
  {
    heading: string;
    subtitle: string;
    importTitle: string;
    uploadTitle: string;
    conceptTitle: string;
    conceptPrompt: string;
    superTitle: string;
  }
> = {
  zh: {
    heading: "想弄懂什么？",
    subtitle: "随时提问、带入资料，或检验你是否真的学会了。",
    importTitle: "贴入外部 AI 讲解 · 闭卷复述验真懂",
    uploadTitle: "带入资料 / 拍题 / 录音",
    conceptTitle: "拆解概念与无提示变式",
    conceptPrompt: "请帮我拆解这个概念，先讲透核心直觉，再出 2 道无提示变式题检验我是否独立掌握。",
    superTitle: "派发多步组合任务",
  },
  en: {
    heading: "What would you like to figure out?",
    subtitle: "Ask a question, bring your materials, or verify what you truly understand.",
    importTitle: "Paste external AI explanation · Blind recall check",
    uploadTitle: "Bring handouts / photos / audio",
    conceptTitle: "Unpack a concept + hint-free variants",
    conceptPrompt:
      "Please unpack this concept: explain the core intuition first, then give me 2 hint-free variant problems to verify independent mastery.",
    superTitle: "Dispatch a multi-step study task",
  },
};

export function AgentGreeting({ locale, heading, subtitle }: { locale?: OpeningLocale; heading?: string; subtitle?: string }) {
  const context = useOpeningLocale();
  const activeLocale = locale ?? context.locale;
  const text = EMPTY_STATE_COPY[activeLocale];
  return <div className="relative flex min-h-24 items-center justify-between gap-4 py-2">
    <div className="min-w-0">
      <div className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-studio-pine">
        <Sparkles size={14} aria-hidden="true" />
        <span>{activeLocale === "en" ? "Study Assistant" : "学习助手"}</span>
      </div>
      <h2 className="text-balance font-serif text-[28px] font-semibold leading-tight tracking-[0.015em] text-text @2xl:text-[36px]">{heading ?? text.heading}</h2>
      <p className="mt-2 hidden text-sm leading-6 text-text-2 @lg:block">{subtitle ?? text.subtitle}</p>
    </div>
    {illustration}
  </div>;
}

export function ExplorationEmptyState({
  showGreeting = true,
  disabled = false,
  locale: localeProp,
  onPrompt,
  onOpenReference,
  onOpenImport,
  onSwitchToSuper,
}: {
  showGreeting?: boolean;
  disabled?: boolean;
  locale?: OpeningLocale;
  onPrompt?: (text: string) => void;
  onOpenReference?: () => void;
  onOpenImport?: () => void;
  onSwitchToSuper?: () => void;
}) {
  const { locale: contextLocale } = useOpeningLocale();
  const activeLocale: OpeningLocale = (localeProp ?? contextLocale) === "en" ? "en" : "zh";
  const text = EMPTY_STATE_COPY[activeLocale];

  const starters: Starter[] = [
    {
      id: "import-external-ai",
      title: text.importTitle,
      icon: BookOpenCheck,
      onClick: () => onOpenImport?.(),
    },
    {
      id: "open-reference",
      title: text.uploadTitle,
      icon: Upload,
      onClick: () => onOpenReference?.(),
    },
    {
      id: "concept-variants",
      title: text.conceptTitle,
      icon: MessageSquareText,
      onClick: () => onPrompt?.(text.conceptPrompt),
    },
    {
      id: "switch-super",
      title: text.superTitle,
      icon: Layers,
      onClick: () => onSwitchToSuper?.(),
    },
  ];

  const prompts: [string, string][] = activeLocale === "zh" ? [
    ["只提示第一步", "请只提示第一步该从哪个条件入手，先别给答案。"],
    ["找一个反例", "请给我的思路找一个最简单的反例，先不要给出完整解答。"],
    ["对比适用条件", "请对比容易混淆的定理各自需要哪些前提。"],
    ["换一道题试试", "请出一道同考点的变式题，只给题目，等我独立完成。"],
  ] : [
    ["Hint for the first step", "Hint at the first step without giving the answer."],
    ["Find a counterexample", "Give me a minimal counterexample without the full solution."],
    ["Compare assumptions", "Compare the assumptions of the relevant theorems."],
    ["Try a variant", "Give me a variant to try without hints or a solution."],
  ];
  return (
    <div className="w-full text-text">
      {showGreeting ? <AgentGreeting locale={activeLocale} /> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {prompts.map(([label, prompt]) => (
          <button key={label} type="button" disabled={disabled} onClick={() => onPrompt?.(prompt)}
            className="group inline-flex min-h-9 items-center gap-1.5 rounded-[18px] border border-line bg-surface px-3.5 py-1 text-left text-xs font-medium text-text transition-colors hover:border-studio-pine/40 hover:bg-studio-pine-soft/45 hover:text-studio-pine focus-visible:outline-2 focus-visible:outline-focus-ring disabled:opacity-50">
            <span>{label}</span>
            <ArrowUpRight size={13} aria-hidden className="text-text-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-studio-pine" />
          </button>
        ))}
      </div>
      <details className="mt-3 text-sm text-text-2">
        <summary className="inline-flex min-h-9 cursor-pointer items-center py-1 text-xs font-medium text-text-3 hover:text-studio-pine">{activeLocale === "zh" ? "更多学习方式" : "More ways to study"}</summary>
        <div className="mt-1 grid gap-1 sm:grid-cols-2">
          {starters.map(({ id, title, icon: Icon, onClick }) => (
            <button key={id} type="button" disabled={disabled} onClick={onClick}
              className="flex min-h-10 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-xs text-text-2 transition-colors hover:bg-studio-well hover:text-studio-pine disabled:opacity-50">
              <Icon size={15} aria-hidden className="shrink-0 text-studio-pine" /><span>{title}</span>
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}
