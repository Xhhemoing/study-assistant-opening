"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronUp,
  Loader2,
  MessageCircle,
  PanelRightClose,
  PenLine,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { VellumMathProse } from "./vellum-math-prose";
import {
  EscapePriority,
  useEscapeLayer,
  useImeSafeComposition,
} from "../../v3/input/keyboard-system";
import {
  createConversation,
  getTutorJobStatus,
  listConversationTurns,
  sendTutorTurn,
  type FetchLike,
} from "../client";

export type PendingCompanionPrompt = {
  id: number;
  text: string;
  activityId?: string | null;
  attemptId?: string | null;
  ensureAttempt?: () => Promise<string | null>;
};

export type ContinuumCompanionPaneProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  variant?: "drawer" | "workbench";
  courseId: string | null;
  courseTitle: string | null;
  nodeId: string | null;
  nodeLabel: string | null;
  sourceId: string | null;
  pendingPrompt: PendingCompanionPrompt | null;
  onConsumePendingPrompt: () => void;
  onSaveReplyToNote?: (replyText: string) => void;
  fetcher?: FetchLike;
};

type CompanionMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  status?: "pending" | "complete" | "failed";
};

export function ContinuumCompanionPane({
  open,
  onOpenChange,
  variant = "drawer",
  courseId,
  courseTitle,
  nodeId,
  nodeLabel,
  sourceId,
  pendingPrompt,
  onConsumePendingPrompt,
  onSaveReplyToNote,
  fetcher = fetch,
}: ContinuumCompanionPaneProps) {
  const [capsuleExpanded, setCapsuleExpanded] = useState(false);
  const [conversationIdByCourse, setConversationIdByCourse] = useState<Record<string, string>>({});
  const [messagesByCourse, setMessagesByCourse] = useState<Record<string, CompanionMessage[]>>({});
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeCourseKey = courseId ?? "workspace";
  const messages = messagesByCourse[activeCourseKey] ?? [];
  const updateCourseMessages = useCallback(
    (targetCourseKey: string, updater: (prev: CompanionMessage[]) => CompanionMessage[]) => {
      setMessagesByCourse((prev) => ({
        ...prev,
        [targetCourseKey]: updater(prev[targetCourseKey] ?? []),
      }));
    },
    [],
  );

  const pollTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastConsumedPromptIdRef = useRef<number | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const { onCompositionStart, onCompositionEnd, isImeBusy } = useImeSafeComposition();

  useEscapeLayer(EscapePriority.OVERLAY_MODAL_OR_SHEET, open || capsuleExpanded, () => {
    if (open) {
      onOpenChange(false);
      return true;
    }
    if (capsuleExpanded) {
      setCapsuleExpanded(false);
      return true;
    }
    return false;
  });

  useEffect(() => {
    const timers = pollTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (open && feedEndRef.current && typeof feedEndRef.current.scrollIntoView === "function") {
      feedEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, open]);

  const pollAssistantReply = useCallback(
    (
      targetCourseKey: string,
      conversationId: string,
      jobId: string,
      submittedTurnId: string,
      placeholderId: string,
      remaining: number,
    ) => {
      if (remaining <= 0) {
        pollTimersRef.current.delete(placeholderId);
        updateCourseMessages(targetCourseKey, (prev) =>
          prev.map((m) =>
            m.id === placeholderId
              ? { ...m, text: "伴学正在整理思路，请稍后刷新查看最新回复。", status: "complete" }
              : m,
          ),
        );
        return;
      }
      const timer = setTimeout(async () => {
        pollTimersRef.current.delete(placeholderId);
        try {
          const job = await getTutorJobStatus(jobId, fetcher);
          if (job.status === "queued" || job.status === "running") {
            pollAssistantReply(
              targetCourseKey,
              conversationId,
              jobId,
              submittedTurnId,
              placeholderId,
              remaining - 1,
            );
            return;
          }
          const turns = await listConversationTurns(conversationId, fetcher);
          // Match the assistant turn paired with the submitted user turnId so overlapping
          // requests never hijack or discard each other's replies.
          const userIndex = turns.findIndex((t) => t.id === submittedTurnId);
          const matchedAssistant =
            userIndex >= 0
              ? turns.slice(userIndex + 1).find((t) => t.role === "assistant")
              : turns.find((t) => t.id === submittedTurnId && t.role === "assistant");
          if (matchedAssistant && matchedAssistant.text.trim()) {
            updateCourseMessages(targetCourseKey, (prev) =>
              prev.map((m) =>
                m.id === placeholderId
                  ? {
                      id: matchedAssistant.id,
                      role: "assistant",
                      text: matchedAssistant.text,
                      status: matchedAssistant.status === "failed" ? "failed" : "complete",
                    }
                  : m,
              ),
            );
          } else {
            updateCourseMessages(targetCourseKey, (prev) =>
              prev.map((m) =>
                m.id === placeholderId
                  ? {
                      ...m,
                      text:
                        job.status === "failed"
                          ? "本次生成未能完成，你可以换个问法再试一次。"
                          : "回复已记录，请继续提问。",
                      status: job.status === "failed" ? "failed" : "complete",
                    }
                  : m,
              ),
            );
          }
        } catch {
          updateCourseMessages(targetCourseKey, (prev) =>
            prev.map((m) =>
              m.id === placeholderId
                ? { ...m, text: "网络连接稍有波动，问题已送达，稍后可重试查看。", status: "failed" }
                : m,
            ),
          );
        }
      }, 1200);
      pollTimersRef.current.set(placeholderId, timer);
    },
    [fetcher, updateCourseMessages],
  );

  const sendMessage = useCallback(
    async (
      rawText: string,
      promptContext?: {
        activityId?: string | null;
        attemptId?: string | null;
        ensureAttempt?: () => Promise<string | null>;
      },
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed || sending) return;

      const courseKey = courseId ?? "workspace";
      setError(null);
      setSending(true);
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const userMsgId = `user-${stamp}`;
      const pendingMsgId = `assistant-pending-${stamp}`;

      updateCourseMessages(courseKey, (prev) => [
        ...prev,
        { id: userMsgId, role: "user", text: trimmed, status: "complete" },
        { id: pendingMsgId, role: "assistant", text: "正在结合当前学习位置思考…", status: "pending" },
      ]);

      try {
        let conversationId = conversationIdByCourse[courseKey];
        if (!conversationId) {
          const created = await createConversation(
            {
              title: courseTitle ? `${courseTitle} · 暖纸伴学` : "暖纸伴学对话",
              courseId,
            },
            fetcher,
          );
          conversationId = created.id;
          setConversationIdByCourse((prev) => ({ ...prev, [courseKey]: created.id }));
        }

        let resolvedAttemptId = promptContext?.attemptId ?? null;
        if (!resolvedAttemptId && promptContext?.ensureAttempt) {
          try {
            resolvedAttemptId = await promptContext.ensureAttempt();
          } catch {
            resolvedAttemptId = null;
          }
        }

        const turn = await sendTutorTurn(
          {
            conversationId,
            text: trimmed,
            contextAnchor: {
              courseId,
              nodeId,
              nodeLabel,
              sourceId,
              activityId: promptContext?.activityId ?? null,
              attemptId: resolvedAttemptId,
              spoilerFence: true,
            },
          },
          fetcher,
        );

        pollAssistantReply(courseKey, conversationId, turn.jobId, turn.turnId, pendingMsgId, 12);
      } catch (err) {
        const message = err instanceof Error ? err.message : "伴学服务暂时不可用，请稍后再试。";
        setError(message);
        updateCourseMessages(courseKey, (prev) => prev.filter((m) => m.id !== pendingMsgId));
      } finally {
        setSending(false);
      }
    },
    [
      conversationIdByCourse,
      courseId,
      courseTitle,
      fetcher,
      nodeId,
      nodeLabel,
      pollAssistantReply,
      sending,
      sourceId,
      updateCourseMessages,
    ],
  );

  useEffect(() => {
    if (!pendingPrompt || sending) return;
    if (lastConsumedPromptIdRef.current === pendingPrompt.id) return;
    lastConsumedPromptIdRef.current = pendingPrompt.id;
    onConsumePendingPrompt();
    void sendMessage(pendingPrompt.text, {
      activityId: pendingPrompt.activityId,
      attemptId: pendingPrompt.attemptId,
      ensureAttempt: pendingPrompt.ensureAttempt,
    });
  }, [onConsumePendingPrompt, pendingPrompt, sendMessage, sending]);

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!input.trim()) return;
    const text = input;
    setInput("");
    if (!open && variant !== "workbench") {
      onOpenChange(true);
      setCapsuleExpanded(false);
    }
    void sendMessage(text);
  };

  if (!open && variant !== "workbench") {
    return (
      <div
        aria-label="轻浮伴学胶囊"
        className="fixed bottom-16 right-8 z-30 flex flex-col items-end gap-2 md:bottom-5 md:right-9"
      >
        {capsuleExpanded ? (
          <div className="w-72 rounded-2xl border border-vellum-hairline-strong bg-vellum-float p-3 shadow-lg backdrop-blur-md">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-vellum-pine">
                <Sparkles className="size-3.5" aria-hidden="true" />
                轻浮伴学
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setCapsuleExpanded(false);
                    onOpenChange(true);
                  }}
                  className="rounded px-1.5 py-0.5 text-[11px] text-vellum-ink-2 hover:bg-vellum-hover"
                >
                  展开侧栏
                </button>
                <button
                  type="button"
                  aria-label="收起伴学胶囊"
                  onClick={() => setCapsuleExpanded(false)}
                  className="rounded p-0.5 text-vellum-ink-3 hover:bg-vellum-hover hover:text-vellum-ink-1"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <form onSubmit={handleFormSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onCompositionStart={onCompositionStart}
                onCompositionEnd={onCompositionEnd}
                placeholder={nodeLabel ? `问「${nodeLabel}」…` : "输入问题，循序引导…"}
                aria-label="向轻浮伴学提问"
                className="min-w-0 flex-1 rounded-xl border border-vellum-hairline bg-vellum-paper px-3 py-1.5 text-xs text-vellum-ink-1 placeholder:text-vellum-ink-3 focus-visible:border-vellum-pine focus-visible:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="发送伴学提问"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-xl bg-vellum-pine text-vellum-paper transition hover:opacity-90 disabled:opacity-40"
              >
                <Send className="size-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => setCapsuleExpanded((prev) => !prev)}
          aria-expanded={capsuleExpanded}
          aria-label="打开轻浮伴学胶囊"
          className="inline-flex items-center gap-1.5 rounded-full border border-vellum-hairline-strong bg-vellum-float px-3.5 py-2 text-xs font-medium text-vellum-ink-1 shadow-md backdrop-blur-md transition hover:border-vellum-pine/50 hover:bg-vellum-hover"
        >
          <Sparkles className="size-3.5 text-vellum-pine" aria-hidden="true" />
          <span>伴学</span>
          <ChevronUp
            className={`size-3.5 text-vellum-ink-3 transition-transform ${capsuleExpanded ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>
    );
  }

  const isWorkbench = variant === "workbench";

  return (
    <aside
      aria-label={isWorkbench ? "主 Agent 工作台" : "伴学侧栏"}
      className={
        isWorkbench
          ? "flex h-full min-h-0 w-full flex-col bg-vellum-paper"
          : "fixed inset-x-0 bottom-14 top-12 z-40 flex flex-col border-t border-vellum-hairline bg-vellum-float backdrop-blur-md md:static md:inset-auto md:z-auto md:w-80 md:shrink-0 md:border-l md:border-t-0 lg:w-96"
      }
    >
      {/* Companion Header */}
      <div className="flex items-center justify-between gap-2 border-b border-vellum-hairline-faint px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-vellum-ink-1">
            <Sparkles className="size-3.5 text-vellum-pine" aria-hidden="true" />
            <span>{isWorkbench ? "主 Agent 强工作台" : "静谧伴学"}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-vellum-ink-3">
            <ShieldCheck className="size-3 shrink-0 text-vellum-jade" aria-hidden="true" />
            <span className="truncate">
              防剧透引导 · {nodeLabel ?? courseTitle ?? "当前书桌"}
            </span>
          </div>
        </div>
        {!isWorkbench ? (
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="收起伴学侧栏"
            className="rounded-lg p-1.5 text-vellum-ink-2 transition hover:bg-vellum-hover hover:text-vellum-ink-1"
          >
            <PanelRightClose className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 vellum-scroll">
        {messages.length === 0 ? (
          <div className="space-y-3 border-b border-vellum-hairline-faint pb-4 text-xs leading-relaxed text-vellum-ink-2">
            <div className="flex items-center gap-1.5 font-medium text-vellum-ink-1">
              <MessageCircle className="size-3.5 text-vellum-pine" aria-hidden="true" />
              <span>随时一起拆解思路、补跳步或出变式自测</span>
            </div>
            <p>
              你可以直接划选正文点击「独立深解 / 补跳步」，也可以点下方快捷指令让 Agent 围绕当前概念深度剖析。
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                { label: "拆解本节核心前提与反例", prompt: `请围绕「${nodeLabel ?? courseTitle ?? "当前课程"}」拆解 3 个最容易漏掉的前提条件，并各给 1 个边界反例。` },
                { label: "出一道考前盲测变式题", prompt: `请针对「${nodeLabel ?? courseTitle ?? "当前课程"}」出 1 道考前中等偏难的变式题，先只给题干不给答案。` },
                { label: "梳理今日最短提分路径", prompt: `基于「${courseTitle ?? "当前课程"}」目前的薄弱与未测项，帮我排出今天 90 分钟最高回报的学习顺序。` },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => void sendMessage(chip.prompt)}
                  className="rounded-full border border-vellum-hairline bg-vellum-float px-2.5 py-1 text-[11px] text-vellum-ink-1 transition hover:border-vellum-pine/50 hover:bg-vellum-pine-wash/50 hover:text-vellum-pine"
                >
                  ✦ {chip.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                msg.role === "user"
                  ? "ml-6 bg-vellum-pine-wash text-vellum-ink-1"
                  : "mr-2 border border-vellum-hairline-faint bg-vellum-float text-vellum-ink-1"
              }`}
            >
              <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-vellum-ink-3">
                <span>{msg.role === "user" ? "我" : "AI 伴学"}</span>
                {msg.role === "assistant" && msg.status === "complete" && onSaveReplyToNote ? (
                  <button
                    type="button"
                    onClick={() => onSaveReplyToNote(`\n【Agent 洞察】\n${msg.text.slice(0, 800)}`)}
                    className="inline-flex items-center gap-0.5 text-vellum-pine hover:underline"
                  >
                    <PenLine className="size-2.5" aria-hidden="true" />
                    存入手记
                  </button>
                ) : null}
              </div>
              {msg.role === "assistant" ? (
                <VellumMathProse text={msg.text} />
              ) : (
                <p className="whitespace-pre-wrap">{msg.text}</p>
              )}
              {msg.status === "pending" ? (
                <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-vellum-pine">
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  思考中…
                </div>
              ) : null}
            </div>
          ))
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Error & Composer */}
      <div className="border-t border-vellum-hairline-faint p-3">
        {error ? (
          <p role="alert" className="mb-2 text-xs text-vellum-crimson">
            {error}
          </p>
        ) : null}
        <form onSubmit={handleFormSubmit} className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onCompositionStart={onCompositionStart}
            onCompositionEnd={onCompositionEnd}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !isImeBusy(event)) {
                event.preventDefault();
                if (input.trim()) {
                  const text = input;
                  setInput("");
                  void sendMessage(text);
                }
              }
            }}
            placeholder="输入你的疑问或卡壳步骤（Enter 发送）…"
            aria-label="向伴学发送消息"
            className="min-w-0 flex-1 resize-none rounded-xl border border-vellum-hairline bg-vellum-paper px-3 py-2 text-xs leading-relaxed text-vellum-ink-1 placeholder:text-vellum-ink-3 focus-visible:border-vellum-pine focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vellum-pine/30"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="发送消息"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-vellum-pine text-vellum-paper transition hover:opacity-90 disabled:opacity-40"
          >
            {sending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="size-4" aria-hidden="true" />
            )}
          </button>
        </form>
      </div>
    </aside>
  );
}
