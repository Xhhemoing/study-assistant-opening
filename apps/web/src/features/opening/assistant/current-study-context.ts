"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { LearningAttempt } from "@aistudy/contracts";
import { conversationObjectHref, validConversationId } from "./conversation-links";
import { studyConversationHref, studyConversationIdentity, type StudyConversationContext } from "./study-conversation-context";

export type CurrentStudyContext = {
  context: StudyConversationContext;
  learningAttempt?: LearningAttempt | null;
  isQuestion: boolean;
  blockedReason?: string;
};
type BoundContext = CurrentStudyContext & { pathname: string; owner: symbol };
let current: BoundContext | null = null;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Hidden practice and lecture panels keep their drafts but cannot supply a question. */
export const StudyContextActive = createContext(true);

/** Register only the workspace's current item, never each card in a list. */
export function useStudyAssistantContext(value: CurrentStudyContext | null) {
  const enabled = useContext(StudyContextActive);
  const owner = useRef(Symbol("study-context"));
  useEffect(() => {
    if (!enabled || !value) return;
    const token = owner.current;
    const original = new URLSearchParams(window.location.search).get("conversation");
    const context = original && value.context.returnTo
      ? { ...value.context, returnTo: conversationObjectHref(value.context.returnTo, original) }
      : value.context;
    current = { ...value, context, pathname: window.location.pathname, owner: token };
    publish();
    return () => { if (current?.owner === token) { current = null; publish(); } };
  }, [enabled, value]);
}

export function useCurrentStudyContext() {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

// Mounted panes can finish creating conversations out of order. Only expose a saved
// conversation for its own attempt (or versioned lesson), and never store its text here.
const tutors = new Map<string, { id: string }>();
function tutorScope(path: string, context?: StudyConversationContext) {
  if (!context?.attemptId && !context?.activityId && !context?.label) return null;
  const item = context.attemptId
    ? [context.courseId, context.attemptId, context.itemVersionId]
    : [studyConversationIdentity({ ...context, fragment: undefined }), context.activityId ? null : context.label];
  return JSON.stringify([path, context.purpose ?? "learning_help", item]);
}

export function useEmbeddedStudyConversation(context: StudyConversationContext | undefined, id: string | null) {
  const scope = typeof window === "undefined" ? null : tutorScope(window.location.pathname, context);
  useEffect(() => {
    if (!scope || !id || !validConversationId(id)) return;
    const report = { id };
    tutors.set(scope, report);
    publish();
    return () => {
      if (tutors.get(scope) !== report) return;
      tutors.delete(scope);
      publish();
    };
  }, [scope, id]);
}

export function useActiveStudy(pathname: string) {
  const current = useCurrentStudyContext();
  const scope = tutorScope(pathname, current?.context);
  const conversation = useSyncExternalStore(subscribe, () => scope ? tutors.get(scope)?.id ?? null : null, () => null);
  if (!current || current.pathname !== pathname) return null;
  const { context, learningAttempt, isQuestion, blockedReason } = current;
  const mismatch = !learningAttempt || context.attemptId !== learningAttempt.id ||
    context.courseId !== learningAttempt.courseId || context.itemVersionId !== (learningAttempt.itemVersionId ?? undefined);
  const error = blockedReason || (isQuestion && mismatch ? "请先开始或恢复这道题，再围绕本题提问。" : undefined);
  // The full-page entry resolves the item from its verified IDs. Never copy the lecture text into a URL.
  const entryHref = error ? "/opening/agent?contextError=1" : studyConversationHref({ ...context, fragment: undefined });
  // The pane must keep its original key when it reports its newly created conversation.
  const href = conversation && !error ? `${entryHref}&conversation=${conversation}` : entryHref;
  return { href, entryHref, context, learningAttempt, error };
}

export function PracticeStudyBinding({ courseId, attempt, retest, returnTo, observationId }: {
  courseId: string; attempt: LearningAttempt | null; retest?: boolean; returnTo?: string; observationId?: string;
}) {
  const value = useMemo<CurrentStudyContext>(() => {
    const current = attempt?.courseId === courseId && !retest ? attempt : null;
    return {
      isQuestion: true, learningAttempt: current && observationId ? { ...current, observationId } : current,
      blockedReason: retest ? "请先独立完成复测，再打开本题辅导。" : undefined,
      context: {
        courseId, attemptId: current?.id, itemVersionId: current?.itemVersionId ?? undefined,
        purpose: "learning_help", label: "本题辅导",
        returnTo: returnTo ?? `/opening/courses/${courseId}/study?mode=practice`,
      },
    };
  }, [courseId, attempt, retest, returnTo, observationId]);
  useStudyAssistantContext(value);
  return null;
}
