import { Sparkles } from "lucide-react";
import { AgentWorkspace } from "../../../../features/opening/assistant/agent-workspace";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { validConversationId } from "../../../../features/opening/assistant/conversation-links";
import { SuperAgentWorkspace } from "../../../../features/opening/super-agent/super-agent-workspace";
import { TransitionLink as Link } from "../../../../features/opening/v3/motion/view-transition";

/**
 * 助理全页（Agent）：
 * - `?mode=super` 或有效 `?run=<uuid>` 时挂载多步任务工坊（SuperAgentWorkspace）；
 * - 裸 `/opening/agent` 及会话/上下文/恢复深链保留完整的 AgentWorkspace（材料阅读与历史对话），
 *   并在裸路由顶部提供语义配色入口直达多步任务工坊。
 */
export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const validRunId =
    typeof query.run === "string" && validConversationId(query.run) ? query.run : null;

  if (query.mode === "super" || validRunId) {
    return (
      <SuperAgentWorkspace
        key={validRunId ?? "super-root"}
        mode="agent"
        initialRunId={validRunId}
      />
    );
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) value.forEach(item => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  const entry = assistantEntry(`/opening/assistant?${params}`);
  const invalidConversation =
    query.conversation !== undefined &&
    (typeof query.conversation !== "string" || !validConversationId(query.conversation));
  const singleConversation =
    !invalidConversation && entry.conversation && validConversationId(entry.conversation)
      ? entry.conversation
      : null;
  const error =
    (invalidConversation ? "对话链接无效，请从对话历史重新打开。" : undefined) ||
    entry.error ||
    (query.contextError === "1" ? "本次提问背景尚未就绪，请返回原内容重新打开。" : undefined);

  const workspace = (
    <AgentWorkspace
      key={JSON.stringify([singleConversation, entry.context, error])}
      initialConversationId={singleConversation}
      initialContext={entry.context}
      initialContextError={error}
    />
  );

  const isDeepLink = Boolean(
    singleConversation || invalidConversation || entry.context || error || entry.fresh,
  );
  if (isDeepLink) {
    return workspace;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1.5 text-cap text-text-2">
        <span className="truncate">需要拆分讲义、冲刺计划、盲测与闪卡？</span>
        <Link
          href="/opening/agent?mode=super"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-pill border border-line-strong bg-bg px-3 text-cap font-medium text-text hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <Sparkles size={12} aria-hidden="true" className="text-accent" />
          <span>进入多步任务工坊</span>
        </Link>
      </div>
      <div className="min-h-0 flex-1">{workspace}</div>
    </div>
  );
}
