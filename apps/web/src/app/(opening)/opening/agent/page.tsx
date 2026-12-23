import { AgentWorkspace } from "../../../../features/opening/assistant/agent-workspace";
import { assistantEntry } from "../../../../features/opening/assistant/assistant-entry";
import { validConversationId } from "../../../../features/opening/assistant/conversation-links";

/**
 * 助理全页（Agent）：
 * - 对话与多步编排都由同一个 AgentWorkspace 承载；
 * - 有效 `?run=<uuid>` 直接进入多步编排，并优先于会话深链。
 */
export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const validRunId =
    typeof query.run === "string" && validConversationId(query.run) ? query.run : null;
  const autoAnalyzeSourceId =
    query.analyze === "1" && typeof query.sourceId === "string" && validConversationId(query.sourceId)
      ? query.sourceId
      : null;
  const autoAnalyzeCourseId =
    typeof query.courseId === "string" && validConversationId(query.courseId)
      ? query.courseId
      : undefined;
  const initialAutoAnalyze =
    !validRunId && autoAnalyzeSourceId
      ? {
          sourceIds: [autoAnalyzeSourceId],
          ...(autoAnalyzeCourseId ? { courseId: autoAnalyzeCourseId } : {}),
        }
      : null;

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

  return (
    <AgentWorkspace
      key={JSON.stringify([singleConversation, entry.context, error, validRunId, autoAnalyzeSourceId, autoAnalyzeCourseId])}
      initialMode={query.mode === "super" || Boolean(validRunId) || Boolean(initialAutoAnalyze) ? "super" : "chat"}
      initialRunId={validRunId}
      initialAutoAnalyze={initialAutoAnalyze}
      initialConversationId={singleConversation}
      initialContext={entry.context}
      initialContextError={error}
    />
  );
}
