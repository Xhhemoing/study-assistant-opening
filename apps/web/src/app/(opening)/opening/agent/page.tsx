import { AgentWorkspace } from "../../../../features/opening/assistant/agent-workspace";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { validConversationId } from "../../../../features/opening/assistant/conversation-links";
import { SuperAgentWorkspace } from "../../../../features/opening/super-agent/super-agent-workspace";

/**
 * 自由探索主入口：默认渲染居中极简 Agent-First 任务画布；
 * 携带 ?conversation= / 上下文绑定 / ?context=none / ?panel=suggestions / ?mode=chat 等深链时，
 * 直接渲染对话工作区以保留全部深链与恢复契约。
 */
export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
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

  const openClassicConversation = Boolean(
    singleConversation ||
      invalidConversation ||
      entry.context ||
      error ||
      entry.fresh ||
      query.panel === "suggestions" ||
      query.mode === "chat",
  );

  if (!openClassicConversation) {
    return <SuperAgentWorkspace mode="agent" />;
  }

  return (
    <AgentWorkspace
      key={JSON.stringify([singleConversation, entry.context, error])}
      initialConversationId={singleConversation}
      initialContext={entry.context}
      initialContextError={error}
    />
  );
}
