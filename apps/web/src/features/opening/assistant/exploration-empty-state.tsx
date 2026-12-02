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
      title: "拆解概念与自由追问",
      description: "把一个概念拆开，继续追问直到真正理解。",
      icon: MessageSquareText,
      onClick: () => onPrompt?.("请帮我拆解这个概念，先说明核心直觉，再列出关键术语和一个可检验的例子。"),
    },
    {
      title: "传资料 / 拍题 / 录音直问",
      description: "把正在看的材料或题目带进来一起读。",
      icon: Upload,
      onClick: () => onOpenReference?.(),
    },
    {
      title: "粘贴外部 AI 讲解 · 安排复述",
      description: "保存讲解，安排一次闭卷复述来检验理解。",
      icon: BookOpenCheck,
      onClick: () => onOpenImport?.(),
    },
    {
      title: "派发多步组合任务",
      description: "并行准备讲义、盲测和候选卡片。",
      icon: Layers,
      onClick: () => onSwitchToSuper?.(),
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center py-8 sm:py-12">
      <h2 className="text-2xl font-semibold tracking-[-0.02em] text-text">想弄懂什么？</h2>
      <p className="mt-1.5 max-w-[54ch] text-meta leading-6 text-text-2">随时提问、带入资料，或交给助手拆解多步任务。</p>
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
