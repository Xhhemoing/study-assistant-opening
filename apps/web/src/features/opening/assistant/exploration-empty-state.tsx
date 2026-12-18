"use client";

import { ArrowUpRight, BookOpenCheck, Layers, MessageSquareText, Upload } from "lucide-react";
import { useOpeningLocale, type OpeningLocale } from "../opening-copy";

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

export function ExplorationEmptyState({
  disabled = false,
  locale: localeProp,
  onPrompt,
  onOpenReference,
  onOpenImport,
  onSwitchToSuper,
}: {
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
      <h2 className="font-serif text-lg font-semibold @3xl:text-xl">{text.heading}</h2>
      <p className="mt-2 hidden text-sm leading-6 @3xl:block text-text-2">{text.subtitle}</p>
      <div className="mt-1 grid grid-cols-2 gap-x-5 @3xl:mt-5 @3xl:grid-cols-1 @3xl:border-t @3xl:border-line">
        {prompts.map(([label, prompt]) => (
          <button key={label} type="button" disabled={disabled} onClick={() => onPrompt?.(prompt)}
            className="group flex min-h-11 w-full items-center justify-between border-b border-line text-sm text-text-2 @3xl:min-h-12 hover:text-studio-pine disabled:opacity-50">
            {label}<ArrowUpRight size={15} aria-hidden className="text-text-3 group-hover:text-studio-pine" />
          </button>
        ))}
      </div>
      <details className="text-sm text-text-2 @3xl:mt-2">
        <summary className="cursor-pointer py-3">{activeLocale === "zh" ? "更多学习方式" : "More ways to study"}</summary>
        {starters.map(({ id, title, icon: Icon, onClick }) => (
          <button key={id} type="button" disabled={disabled} onClick={onClick}
            className="flex min-h-11 w-full items-center gap-2 text-left hover:text-text disabled:opacity-50">
            <Icon size={15} aria-hidden />{title}
          </button>
        ))}
      </details>
    </div>
  );
}
