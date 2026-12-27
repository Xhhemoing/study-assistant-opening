import { openingAliasHref, type LegacySearchParams } from "../shell/legacy-routes";
import { parseStudyConversationContext, studyConversationIdentity, type StudyConversationContext, type StudyConversationQuery } from "./study-conversation-context";

export type AssistantPromptRequest = { id: string; text: string };
export type AssistantEntry = { promptRequest?: AssistantPromptRequest; key: string; label: string; context?: StudyConversationContext; error?: string; conversation: string | null; fresh: boolean };
const contextKeys = ["courseId", "activityId", "attemptId", "itemVersionId", "kcMappingVersion", "purpose", "blockId", "contentVersion", "source", "version", "page", "chunkId", "fragment", "label", "returnTo"] as const;

/** Only named context fields enter the existing strict identity/version parser. */
export function assistantEntry(href: string, currentPath = "/opening/today"): AssistantEntry {
  const url = new URL(href, "https://study.invalid");
  const query: StudyConversationQuery = {};
  for (const key of contextKeys) if (url.searchParams.has(key)) query[key] = url.searchParams.get(key)!;
  const course = /^\/opening\/courses\/([0-9a-f-]{36})(?:\/|$)/.exec(currentPath)?.[1];
  const unbound = url.searchParams.get("context") === "none";
  if (!Object.keys(query).length && course && !unbound) query.courseId = course;
  const parsed = parseStudyConversationContext(query);
  const { context } = parsed;
  // 学习页按当前题目的作答记录绑定提问；讲解、示范、页面加载中都应能直接提问。
  const error = parsed.error ?? null;
  const rawConversation = url.searchParams.get("conversation")?.trim() || null;
  const conversation = unbound || error ? null : rawConversation;
  const fresh = unbound || Boolean(error) || (!conversation && Boolean(context?.attemptId || context?.activityId || context?.sourceId || context?.fragment));
  return { key: `${studyConversationIdentity(context)}:${context?.purpose ?? "learning_help"}:${fresh ? "fresh" : conversation ?? "chat"}:${error ?? ""}`,
    label: context?.label || (context?.fragment ? "选中内容" : context?.sourceId ? "材料提问" : context?.courseId ? "课程提问" : "自由提问"),
    context: context ?? undefined, error: error ?? undefined, conversation, fresh };
}

export function assistantRedirect(query: LegacySearchParams): string {
  return openingAliasHref("/opening/agent", query);
}
