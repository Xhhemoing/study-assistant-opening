import type { StudyContextAnchor, TurnRecord } from "@aistudy/contracts";
import { studyConversationIdentity, type StudyConversationContext } from "./study-conversation-context";

const identityFields = ["courseId", "activityId", "blockId", "contentVersion", "attemptId", "itemVersionId", "kcMappingVersion", "sourceId", "sourceVersion", "page", "chunkId"] as const;
const mismatch = "这段对话与原来的学习内容不一致。请回到原题或资料重新打开提问。";

export type ResolveBoundConversationOptions = {
  /**
   * Ordinary unanchored URLs (e.g. /opening/agent?conversation=<id>) may open legacy saved
   * conversations mixing anchored and unanchored (or cross-anchor) turns as ordinary unbound chats.
   */
  allowMixedHistoryAsOrdinary?: boolean;
};

function hasIdentityFields(anchor: StudyContextAnchor): boolean {
  return identityFields.some(key => anchor[key] != null);
}

function hasExplicitContext(requested?: StudyConversationContext): boolean {
  return Boolean(requested && Object.values(requested).some(value => value !== undefined));
}

/** The caller owns and has decoded these turns. Query metadata never establishes a saved binding. */
export function resolveBoundConversationContext(
  turns: readonly TurnRecord[],
  requested?: StudyConversationContext,
  options?: ResolveBoundConversationOptions,
): { context?: StudyConversationContext; error?: string } {
  // A verified system-query receipt is not evidence about a learning item.
  const questions = turns.filter(turn => turn.role === "user" && !turn.systemQuery);
  const explicitRequested = hasExplicitContext(requested);
  if (!questions.length) return requested ? { context: requested } : {};
  const anchor = [...questions].reverse().find(turn => turn.contextAnchor)?.contextAnchor;
  if (!anchor) return explicitRequested ? { error: mismatch } : {};
  const anchorHasIdentity = hasIdentityFields(anchor);
  const hasMixedAnchors = questions.some(turn =>
    Boolean(turn.contextAnchor) !== Boolean(anchor)
    || identityFields.some(key => (turn.contextAnchor?.[key] ?? undefined) !== (anchor[key] ?? undefined))
    || (!anchorHasIdentity && turn.contextAnchor?.purpose !== anchor.purpose),
  );
  if (hasMixedAnchors) {
    if (options?.allowMixedHistoryAsOrdinary && !explicitRequested) return {};
    return { error: mismatch };
  }
  if (identityFields.some(key => requested?.[key] !== undefined && requested[key] !== (anchor[key] ?? undefined))) return { error: mismatch };
  if (!anchorHasIdentity && requested?.purpose !== undefined && requested.purpose !== anchor.purpose) return { error: mismatch };
  const context: StudyConversationContext = Object.fromEntries(Object.entries(anchor).filter(([, value]) => value != null));
  for (const key of ["label", "returnTo", "fragment"] as const) if (requested?.[key] !== undefined) context[key] = requested[key];
  return { context };
}

export function boundConversationContextChanged(
  verifiedContext: StudyConversationContext | undefined,
  prepared: StudyConversationContext | undefined,
): boolean {
  const hasPrepared = hasExplicitContext(prepared);
  const hasVerified = hasExplicitContext(verifiedContext);
  if (!hasPrepared || !hasVerified) return hasPrepared !== hasVerified;
  const normalizedPrepared: StudyConversationContext = {
    ...prepared,
    ...(prepared!.sourceVersion == null && verifiedContext?.sourceVersion != null ? { sourceVersion: verifiedContext.sourceVersion } : {}),
    ...(prepared!.page == null && verifiedContext?.page != null ? { page: verifiedContext.page } : {}),
  };
  const verifiedIdentity = studyConversationIdentity(verifiedContext);
  const preparedIdentity = studyConversationIdentity(normalizedPrepared);
  if (verifiedIdentity !== preparedIdentity) return true;
  if (preparedIdentity === studyConversationIdentity(undefined)) {
    return (verifiedContext?.purpose ?? "learning_help") !== (prepared!.purpose ?? "learning_help");
  }
  return false;
}
