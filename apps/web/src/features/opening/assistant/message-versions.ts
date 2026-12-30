import type { ChatMessageView } from "./message-model";

export type MessageVersionGroup = {
  id: string;
  kind: "user" | "assistant";
  messageIds: string[];
  activeIndex: number;
  pairedGroupId?: string;
};

export type PendingVersionLink = {
  kind: "edit" | "regenerate";
  sourceUserId?: string;
  sourceAssistantId?: string;
  knownIds: readonly string[];
  linkedUserId?: string;
  linkedAssistantId?: string;
};

export type MessageVersionState = { groups: MessageVersionGroup[]; pending: PendingVersionLink | null };
export type MessageVersionBadge = { groupId: string; kind: "user" | "assistant"; index: number; total: number };
export const EMPTY_VERSION_STATE: MessageVersionState = { groups: [], pending: null };

function appendToGroup(groups: MessageVersionGroup[], kind: "user" | "assistant", existingId: string, newId: string, pairedGroupId?: string) {
  const existingIndex = groups.findIndex(group => group.kind === kind && group.messageIds.includes(existingId));
  if (existingIndex >= 0) {
    const group = groups[existingIndex]!;
    if (group.messageIds.includes(newId)) return { groups, groupId: group.id };
    const messageIds = [...group.messageIds, newId];
    const next = [...groups];
    next[existingIndex] = { ...group, messageIds, activeIndex: messageIds.length - 1, ...(pairedGroupId ? { pairedGroupId } : {}) };
    return { groups: next, groupId: group.id };
  }
  const id = `${kind}:${existingId}`;
  return { groups: [...groups, { id, kind, messageIds: [existingId, newId], activeIndex: 1, ...(pairedGroupId ? { pairedGroupId } : {}) }], groupId: id };
}

/** Links newly arrived real turns into the pending edit/regenerate group without mutating history. */
export function reconcileVersionState(state: MessageVersionState, messages: readonly ChatMessageView[]): MessageVersionState {
  const pending = state.pending;
  if (!pending) return state;
  const known = new Set(pending.knownIds);
  const newUser = !pending.linkedUserId ? messages.find(m => m.role === "user" && !known.has(m.id)) : undefined;
  const newAssistant = !pending.linkedAssistantId ? messages.find(m => m.role === "assistant" && m.status !== "pending" && !known.has(m.id)) : undefined;
  if (!newUser && !newAssistant) return state;

  let groups = state.groups;
  let userGroupId: string | undefined;
  let assistantGroupId: string | undefined;
  if (pending.sourceUserId && newUser) {
    ({ groups, groupId: userGroupId } = appendToGroup(groups, "user", pending.sourceUserId, newUser.id));
  } else if (pending.linkedUserId) {
    userGroupId = groups.find(g => g.kind === "user" && g.messageIds.includes(pending.linkedUserId!))?.id;
  }
  if (pending.sourceAssistantId && newAssistant) {
    ({ groups, groupId: assistantGroupId } = appendToGroup(groups, "assistant", pending.sourceAssistantId, newAssistant.id, userGroupId));
  }
  if (userGroupId && assistantGroupId) {
    groups = groups.map(g => g.id === userGroupId ? { ...g, pairedGroupId: assistantGroupId } : g);
  }
  const linkedUserId = pending.linkedUserId ?? newUser?.id;
  const linkedAssistantId = pending.linkedAssistantId ?? newAssistant?.id;
  const done = pending.kind === "regenerate"
    ? Boolean(linkedAssistantId && (!pending.sourceUserId || linkedUserId))
    : Boolean(linkedUserId && (linkedAssistantId || !pending.sourceAssistantId));
  return { groups, pending: done ? null : { ...pending, linkedUserId, linkedAssistantId } };
}

export function selectMessageVersion(state: MessageVersionState, groupId: string, nextIndex: number): MessageVersionState {
  const target = state.groups.find(g => g.id === groupId);
  if (!target?.messageIds.length) return state;
  const clamped = Math.max(0, Math.min(target.messageIds.length - 1, nextIndex));
  if (clamped === target.activeIndex) return state;
  return {
    ...state,
    groups: state.groups.map(g => {
      if (g.id === groupId) return { ...g, activeIndex: clamped };
      if (target.kind === "user" && target.pairedGroupId && g.id === target.pairedGroupId && clamped < g.messageIds.length) {
        return { ...g, activeIndex: clamped };
      }
      return g;
    }),
  };
}

export function resolveVersionedMessages(messages: ChatMessageView[], state: MessageVersionState, showAll: boolean) {
  const presentIds = new Set(messages.map(m => m.id));
  const badges: Record<string, MessageVersionBadge> = {};
  const hiddenIds = new Set<string>();
  for (const group of state.groups) {
    const activeIds = group.messageIds.filter(id => presentIds.has(id));
    if (activeIds.length < 2) continue;
    const activeIndex = Math.max(0, Math.min(activeIds.length - 1, group.activeIndex));
    activeIds.forEach((id, index) => {
      badges[id] = { groupId: group.id, kind: group.kind, index, total: activeIds.length };
      if (!showAll && index !== activeIndex) hiddenIds.add(id);
    });
  }
  return { visibleMessages: showAll ? messages : messages.filter(m => !hiddenIds.has(m.id)), badges, hiddenCount: hiddenIds.size };
}
