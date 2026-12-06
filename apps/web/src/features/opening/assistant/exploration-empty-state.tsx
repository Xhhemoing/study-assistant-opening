"use client";

import { BookOpenCheck, Layers, MessageSquareText, Upload } from "lucide-react";

type Starter = {
  title: string;
  description: string;
  icon: typeof MessageSquareText;
  onClick: () => void;
};

export function ExplorationEmptyState({ disabled = false, onPrompt, onOpenReference, onOpenImport, onSwitchToSuper }: {
  disabled?: boolean;
  onPrompt?: (text: string) => void;
  onOpenReference?: () => void;
  onOpenImport?: () => void;
  onSwitchToSuper?: () => void;
}) {
  const starters: Starter[] = [
    {
      title: "贴入外部 AI 讲解 · 闭卷复述验真懂",
      description: "刚在豆包或 ChatGPT 看懂了？保存讲解并安排闭卷复述，验出真懂还是假懂。",
      icon: BookOpenCheck,
      onClick: () => onOpenImport?.(),
    },
    {
      title: "带入资料 / 拍题 / 录音",
      description: "上传讲义 PDF、拍题或录音作为参考资料，随时围绕原文追问与自测。",
      icon: Upload,
      onClick: () => onOpenReference?.(),
    },
    {
      title: "拆解概念与无提示变式",
      description: "先讲透直觉，再出 2 道无提示变式题检验独立掌握。",
      icon: MessageSquareText,
      onClick: () => onPrompt?.("请帮我拆解这个概念，先讲透核心直觉，再出 2 道无提示变式题检验我是否独立掌握。"),
    },
    {
      title: "派发多步组合任务",
      description: "并行准备讲义、盲测题与错因复习卡片。",
      icon: Layers,
      onClick: () => onSwitchToSuper?.(),
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center py-8 sm:py-12">
      <h2 className="text-2xl font-semibold tracking-[-0.02em] text-text">想弄懂什么？</h2>
      <p className="mt-1.5 max-w-[54ch] text-meta leading-6 text-text-2">随时提问、带入资料，或检验你是否真的学会了。</p>
      <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {starters.map(({ title, description, icon: Icon, onClick }) => (
          <button key={title} type="button" disabled={disabled} onClick={onClick} className="group rounded-panel border border-line/80 bg-surface/85 px-4 py-3.5 text-left transition-colors hover:border-line-strong hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
            <span className="flex items-start gap-3">
              <Icon size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-text-2 transition-colors group-hover:text-accent" />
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
