"use client";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Play } from "lucide-react";
import { useState } from "react";
import type { AgentAppAction } from "@aistudy/contracts";
import { TransitionLink } from "../v3/motion/view-transition";

function label(action: AgentAppAction): string {
  if (action.label.trim()) return action.label;
  switch (action.kind) {
    case "create_course": return `创建课程「${action.title}」`;
    case "update_course": return action.archived ? "归档课程" : "更新课程信息";
    case "attach_material_to_course": return "将资料归入课程";
    case "detach_material_from_course": return "从课程移除资料";
    case "set_material_purpose": return "调整资料学习用途";
    case "organize_course_from_materials": return "一键创建课程并归入资料";
    case "upsert_course_goal": return "更新课程学习目标与节奏";
    case "import_text_material": return `导入学习资料「${action.title}」`;
    case "import_external_material": return "从外部资料源导入材料";
    case "create_review_cards": return `批量保存 ${action.cards.length} 张复习卡`;
    case "update_review_card": return action.archived ? "归档复习卡" : "更新复习卡内容";
    case "create_study_note": return "保存到知识库笔记";
    case "append_study_note": return "追加内容到学习笔记";
    case "compile_formula_sheet": return `整理公式速查表「${action.title}」`;
    case "create_study_task": return "加入今日计划";
    case "update_study_task": return action.completed ? "标记任务已完成" : "调整学习计划任务";
    case "schedule_weak_skill_drill": return `安排薄弱点专项加练「${action.skillTitle}」`;
    case "save_memory": return "保存为待确认记忆";
    case "update_explanation_profile": return "更新讲解偏好";
    case "export_workspace_data": return "打开资料导出页面";
    case "open_route": return "打开目标页面";
  }
}

export function AppActionCards({
  actions,
  onExecute,
}: {
  actions: AgentAppAction[];
  onExecute: (action: AgentAppAction) => Promise<{ message: string; href?: string }>;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [executed, setExecuted] = useState<Record<string, { message: string; href?: string }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (!actions.length) return null;

  async function handleRun(action: AgentAppAction) {
    setPending(action.id);
    setErrors(current => {
      const next = { ...current };
      delete next[action.id];
      return next;
    });
    try {
      const result = await onExecute(action);
      setExecuted(current => ({ ...current, [action.id]: result }));
    } catch (error) {
      const message = error instanceof Error && error.message.trim()
        ? error.message
        : "操作未能完成，请稍后重试。";
      setErrors(current => ({ ...current, [action.id]: message }));
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-2 rounded-ctl border border-accent/30 bg-accent-soft/40 p-3" aria-label="可执行的学习操作">
      <p className="text-cap font-semibold text-text">可以直接帮你完成</p>
      {actions.map(action => {
        const done = executed[action.id];
        const error = errors[action.id];
        return (
          <div key={action.id} className="space-y-1.5 rounded-ctl border border-line bg-surface px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 text-meta text-text">{label(action)}</span>
              {done ? (
                <span className="inline-flex items-center gap-1 text-cap font-medium text-accent">
                  <CheckCircle2 size={13} aria-hidden="true" />
                  {done.message || "已完成"}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => void handleRun(action)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-ink px-3 text-cap font-medium text-on-ink hover:bg-ink/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  {pending === action.id ? (
                    <Loader2 size={13} className="motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    <Play size={13} aria-hidden="true" />
                  )}
                  {error ? "重试" : "执行"}
                </button>
              )}
              {done?.href ? (
                <TransitionLink
                  href={done.href}
                  className="inline-flex items-center gap-1 text-cap text-accent underline-offset-2 hover:underline"
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  打开
                </TransitionLink>
              ) : null}
            </div>
            {error ? (
              <p role="alert" className="flex items-center gap-1.5 text-cap text-danger">
                <AlertTriangle size={12} aria-hidden="true" className="shrink-0" />
                <span>{error}</span>
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
