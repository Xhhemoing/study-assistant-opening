"use client";

import { BookOpenCheck, Layers, MessageSquareText, Upload } from "lucide-react";
import { useOpeningLocale, type OpeningLocale } from "../opening-copy";

type Starter = {
  id: string;
  title: string;
  description: string;
  icon: typeof MessageSquareText;
  onClick: () => void;
};

const EMPTY_STATE_COPY: Record<
  OpeningLocale,
  {
    heading: string;
    subtitle: string;
    importTitle: string;
    importDesc: string;
    uploadTitle: string;
    uploadDesc: string;
    conceptTitle: string;
    conceptDesc: string;
    conceptPrompt: string;
    superTitle: string;
    superDesc: string;
  }
> = {
  zh: {
    heading: "想弄懂什么？",
    subtitle: "随时提问、带入资料，或检验你是否真的学会了。",
    importTitle: "贴入外部 AI 讲解 · 闭卷复述验真懂",
    importDesc: "刚在豆包或 ChatGPT 看懂了？保存讲解并安排闭卷复述，验出真懂还是假懂。",
    uploadTitle: "带入资料 / 拍题 / 录音",
    uploadDesc: "上传讲义 PDF、拍题或录音作为参考资料，随时围绕原文追问与自测。",
    conceptTitle: "拆解概念与无提示变式",
    conceptDesc: "先讲透直觉，再出 2 道无提示变式题检验独立掌握。",
    conceptPrompt: "请帮我拆解这个概念，先讲透核心直觉，再出 2 道无提示变式题检验我是否独立掌握。",
    superTitle: "派发多步组合任务",
    superDesc: "并行准备讲义、盲测题与错因复习卡片。",
  },
  en: {
    heading: "What would you like to figure out?",
    subtitle: "Ask a question, bring your materials, or verify what you truly understand.",
    importTitle: "Paste external AI explanation · Blind recall check",
    importDesc: "Just read an answer in ChatGPT? Save it and schedule a closed-book recall check.",
    uploadTitle: "Bring handouts / photos / audio",
    uploadDesc: "Upload PDFs, problem photos, or recordings to ask cited questions and self-test.",
    conceptTitle: "Unpack a concept + hint-free variants",
    conceptDesc: "Build core intuition first, then verify unaided mastery with 2 hint-free problems.",
    conceptPrompt:
      "Please unpack this concept: explain the core intuition first, then give me 2 hint-free variant problems to verify independent mastery.",
    superTitle: "Dispatch a multi-step study task",
    superDesc: "Prepare study notes, blind checks, and review cards in one coordinated run.",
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
      description: text.importDesc,
      icon: BookOpenCheck,
      onClick: () => onOpenImport?.(),
    },
    {
      id: "open-reference",
      title: text.uploadTitle,
      description: text.uploadDesc,
      icon: Upload,
      onClick: () => onOpenReference?.(),
    },
    {
      id: "concept-variants",
      title: text.conceptTitle,
      description: text.conceptDesc,
      icon: MessageSquareText,
      onClick: () => onPrompt?.(text.conceptPrompt),
    },
    {
      id: "switch-super",
      title: text.superTitle,
      description: text.superDesc,
      icon: Layers,
      onClick: () => onSwitchToSuper?.(),
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center py-8 sm:py-12">
      <h2 className="text-2xl font-semibold tracking-[-0.02em] text-text">{text.heading}</h2>
      <p className="mt-1.5 max-w-[54ch] text-meta leading-6 text-text-2">{text.subtitle}</p>
      <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {starters.map(({ id, title, description, icon: Icon, onClick }) => (
          <button
            key={id}
            type="button"
            disabled={disabled}
            onClick={onClick}
            className="group rounded-panel border border-line/80 bg-surface/85 px-4 py-3.5 text-left transition-colors hover:border-line-strong hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <span className="flex items-start gap-3">
              <Icon
                size={17}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-text-2 transition-colors group-hover:text-accent"
              />
              <span className="min-w-0">
                <span className="block text-ui font-medium text-text">{title}</span>
                <span className="mt-0.5 block text-cap leading-5 text-text-2">{description}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
