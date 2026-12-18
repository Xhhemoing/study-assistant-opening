"use client";

import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AssistantView, type AssistantViewProps, type LocalSubmissionState } from "./assistant-view";
import { conversationObjectHref, validConversationId } from "./conversation-links";

export type HostedConversationSubmissionState = LocalSubmissionState & {
  settlementVersion: number;
};

const noop = () => {};
const EMPTY_SUBMISSION_STATE: HostedConversationSubmissionState = {
  active: null,
  unresolvedSubmissions: [],
  clearUnresolvedSubmission: noop,
  settlementVersion: 0,
};

type PropsRef = { current: AssistantViewProps };
type Mount = { token: symbol; order: number; owner: Session; target: HTMLDivElement; companion: boolean; hidden: boolean; props?: AssistantViewProps; latestPropsRef: PropsRef };
type Session = { key: string; conversationId: string | null; props: AssistantViewProps; container: HTMLDivElement; mounts: Mount[]; creating: boolean;
  awaitingPromotion: boolean; retained: { pending: boolean; volatile: boolean }; lastUsed: number;
  parked: boolean; resumeVersion: number; submission: HostedConversationSubmissionState;
  focused?: HTMLElement | null; scroll?: Array<{ element: HTMLElement; top: number; left: number }> };
type Host = {
  freshRevision: number;
  mount: (key: string, props: AssistantViewProps, target: HTMLDivElement, companion: boolean, latestPropsRef?: PropsRef) => () => void;
  updateStart: (key: string, start: AssistantViewProps["start"]) => void;
  notifyMountPropsChange: () => void;
  subscribeSubmission: (listener: () => void) => () => void;
  getSubmissionSnapshot: (conversationId: string | null | undefined) => HostedConversationSubmissionState;
};
const ConversationHost = createContext<Host | null>(null);

export function useHostedConversationSubmission(conversationId?: string | null): HostedConversationSubmissionState {
  const host = useContext(ConversationHost);
  return useSyncExternalStore(
    listener => host ? host.subscribeSubmission(listener) : noop,
    () => host ? host.getSubmissionSnapshot(conversationId) : EMPTY_SUBMISSION_STATE,
    () => EMPTY_SUBMISSION_STATE,
  );
}

function isElementHidden(element: HTMLElement | null): boolean {
  return Boolean(element?.closest("[hidden],[inert]"));
}

function observeAncestorVisibility(element: HTMLElement, onChange: (hidden: boolean) => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  let last = isElementHidden(element);
  const check = () => {
    const next = isElementHidden(element);
    if (next !== last) {
      last = next;
      onChange(next);
    }
  };
  const observer = new MutationObserver(check);
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    observer.observe(node, { attributes: true, attributeFilter: ["hidden", "inert", "class"] });
  }
  return () => observer.disconnect();
}

/** Ordinary chats live above routes; only their fixed portal container moves between visible slots. */
export function ConversationCompanionProvider({ children }: { children: ReactNode }) {
  const sessions = useRef(new Map<string, Session>());
  const parking = useRef<HTMLDivElement>(null);
  const mountOrder = useRef(0);
  const submissionListeners = useRef(new Set<() => void>());
  const [, redraw] = useState(0);
  const [freshRevision, setFreshRevision] = useState(0);
  const render = useCallback(() => redraw(value => value + 1), []);
  const notifySubmissionListeners = useCallback(() => {
    submissionListeners.current.forEach(listener => listener());
  }, []);
  const evictIdle = useCallback(() => {
    let evicted = false;
    for (const session of [...sessions.current.values()]) {
      if (!session.mounts.length && !session.conversationId && !session.creating && !session.retained.pending && !session.retained.volatile) {
        sessions.current.delete(session.key);
        session.container.remove();
        evicted = true;
      }
    }
    const idle = [...sessions.current.values()].filter(session => !session.mounts.length && !session.creating && !session.retained.pending && !session.retained.volatile)
      .sort((left, right) => right.lastUsed - left.lastUsed);
    for (const session of idle.slice(8)) { sessions.current.delete(session.key); session.container.remove(); evicted = true; }
    if (evicted) notifySubmissionListeners();
  }, [notifySubmissionListeners]);
  const find = useCallback((key: string, id?: string | null) => id ? [...sessions.current.values()].find(session => session.conversationId === id) : sessions.current.get(key), []);
  const position = useCallback((session: Session) => {
    const target = session.mounts.at(-1)?.target ?? parking.current;
    if (target && session.container.parentNode !== target) {
      const focused = document.activeElement instanceof HTMLElement && session.container.contains(document.activeElement) ? document.activeElement : null;
      if (focused) session.focused = focused;
      if (session.container.parentNode && session.container.parentNode !== parking.current) {
        session.scroll = [session.container, ...session.container.querySelectorAll<HTMLElement>("*")]
          .filter(element => element.scrollTop || element.scrollLeft).map(element => ({ element, top: element.scrollTop, left: element.scrollLeft }));
      }
      target.appendChild(session.container);
      if (target !== parking.current && !target.closest("[hidden],[inert]")) {
        session.scroll?.forEach(({ element, top, left }) => { element.scrollTop = top; element.scrollLeft = left; });
        const restore = focused ?? (document.activeElement === document.body ? session.focused : null);
        if (restore?.isConnected) restore.focus({ preventScroll: true });
      }
    }
  }, []);
  const mount = useCallback<Host["mount"]>((key, props, target, companion, latestPropsRef) => {
    const initialHidden = isElementHidden(target);
    let session = find(key, props.initialConversationId);
    if (!session) {
      const container = document.createElement("div");
      container.className = "h-full min-h-0 w-full";
      session = { key, props, container, conversationId: props.initialConversationId ?? null, mounts: [], creating: false,
        awaitingPromotion: Boolean(props.initialConversationId && [...sessions.current.values()].some(other => other.creating)),
        retained: { pending: true, volatile: true }, lastUsed: mountOrder.current + 1, parked: initialHidden, resumeVersion: 0,
        submission: EMPTY_SUBMISSION_STATE };
      sessions.current.set(key, session);
    } else {
      const previousActive = session.mounts.at(-1);
      const promotedBoundVerification = Boolean(!companion && props.resumeBoundConversation && !session.props.resumeBoundConversation);
      if (!companion) {
        session.props = {
          ...session.props,
          ...(props.api !== undefined ? { api: props.api } : {}),
          ...(props.start !== undefined ? { start: props.start } : {}),
          ...(props.initialTitle !== undefined ? { initialTitle: props.initialTitle } : {}),
          ...(props.agent !== undefined ? { agent: props.agent } : {}),
          ...(props.resumeBoundConversation ? { resumeBoundConversation: true } : {}),
        };
      }
      if (initialHidden) {
        session.parked = true;
      } else if (props.agent && session.conversationId && !session.creating
        && (session.parked || previousActive?.companion || promotedBoundVerification)) {
        // Refresh a saved Agent conversation when it becomes visible again (e.g. A -> B -> A)
        // or takes over a companion-created portal so bound-context verification and any other
        // tab's active saved job are rechecked while preserving local drafts and ephemeral replies.
        session.parked = false;
        session.resumeVersion += 1;
      } else {
        session.parked = false;
      }
    }
    const token = Symbol("conversation-mount");
    const entry: Mount = { token, order: ++mountOrder.current, owner: session, target, companion, hidden: initialHidden, props, latestPropsRef: latestPropsRef ?? { current: props } };
    session.lastUsed = entry.order;
    session.mounts.push(entry);
    const stopObserving = observeAncestorVisibility(target, hidden => {
      entry.hidden = hidden;
      const owned = entry.owner;
      if (owned.mounts.at(-1) === entry) {
        if (hidden) {
          owned.parked = true;
        } else {
          if (entry.props?.agent && owned.parked && owned.conversationId && !owned.creating) {
            owned.resumeVersion += 1;
          }
          owned.parked = false;
        }
      }
      render();
    });
    position(session); render();
    return () => {
      stopObserving();
      const owned = entry.owner;
      owned.mounts = owned.mounts.filter(mount => mount.token !== token);
      const nextActive = owned.mounts.at(-1);
      if (!nextActive || nextActive.hidden) {
        owned.parked = true;
      } else {
        if (nextActive.props?.agent && owned.parked && owned.conversationId && !owned.creating) {
          owned.resumeVersion += 1;
        }
        owned.parked = false;
      }
      position(owned); evictIdle(); render();
    };
  }, [find, position, render, evictIdle]);
  const updateStart = useCallback<Host["updateStart"]>((key, start) => {
    const session = sessions.current.get(key);
    if (session && session.props.start !== start) { session.props = { ...session.props, start }; render(); }
  }, [render]);
  const subscribeSubmission = useCallback((listener: () => void) => {
    submissionListeners.current.add(listener);
    return () => { submissionListeners.current.delete(listener); };
  }, []);
  const getSubmissionSnapshot = useCallback((conversationId: string | null | undefined) => {
    if (!conversationId) return EMPTY_SUBMISSION_STATE;
    const session = [...sessions.current.values()].find(item => item.conversationId === conversationId);
    return session?.submission ?? EMPTY_SUBMISSION_STATE;
  }, []);
  const host = useMemo(
    () => ({ freshRevision, mount, updateStart, notifyMountPropsChange: render, subscribeSubmission, getSubmissionSnapshot }),
    [freshRevision, mount, updateStart, render, subscribeSubmission, getSubmissionSnapshot],
  );
  return <ConversationHost.Provider value={host}>
    {children}
    <div ref={parking} hidden inert aria-hidden="true" data-conversation-parking="true" />
    {[...sessions.current.values()].map(session => {
      const active = session.mounts.at(-1);
      const isParked = !active || active.hidden;
      if (isParked) session.parked = true;
      const displayProps = active ? (active.props ?? {}) : session.props;
      const blocked = session.awaitingPromotion && [...sessions.current.values()].some(other => other !== session && other.creating);
      const externalDisabled = Boolean(active && !active.companion && active.latestPropsRef.current.interactionDisabled);
      return createPortal(<div className="flex h-full min-h-0 w-full flex-col">
        {blocked ? <p role="status" className="shrink-0 px-4 py-2 text-xs text-text-2">正在确认新对话的保存结果，确认后即可继续输入。</p> : null}
        <div className="min-h-0 flex-1"><AssistantView {...session.props}
        implicitResumeVersion={session.resumeVersion > 0 ? session.resumeVersion : session.props.implicitResumeVersion}
        agent={Boolean(displayProps.agent)}
        resumeBoundConversation={Boolean(session.props.resumeBoundConversation)}
        initialTitle={displayProps.initialTitle}
        companion={active?.companion ?? false}
        parked={isParked}
        interactionDisabled={blocked || externalDisabled}
        isActiveConversation={() => session.mounts.length > 0}
        objectHref={href => conversationObjectHref(href, session.conversationId)}
        onConversationChange={id => {
          const visible = session.mounts.at(-1);
          if (visible && !visible.companion) visible.props?.onConversationChange?.(id);
        }}
        onLocalStreamChange={(streaming, id) => {
          const visible = session.mounts.at(-1);
          if (visible && !visible.companion) visible.latestPropsRef.current.onLocalStreamChange?.(streaming, id);
        }}
        onAgentOpenImport={active && !active.companion ? () => active.latestPropsRef.current.onAgentOpenImport?.() : undefined}
        onAgentSwitchSuper={active && !active.companion ? () => active.latestPropsRef.current.onAgentSwitchSuper?.() : undefined}
        onAgentAnalyzeSources={active && !active.companion ? payload => active.latestPropsRef.current.onAgentAnalyzeSources?.(payload) : undefined}
        // A saved identity must leave its fixed slot through the explicit fresh route,
        // or the enclosing Agent workspace's explicit reset callback.
        onStartNew={displayProps.onStartNew ?? (session.conversationId ? undefined : () => setFreshRevision(value => value + 1))}
        onStartNewGuardChange={active && !active.companion ? active.props?.onStartNewGuardChange : undefined}
        onRetainStateChange={state => {
          if (session.retained.pending === state.pending && session.retained.volatile === state.volatile) return;
          session.retained = state; evictIdle(); render();
        }}
        onConversationCreateStateChange={creating => {
          session.creating = creating;
          if (!creating && ![...sessions.current.values()].some(other => other.creating)) sessions.current.forEach(other => { other.awaitingPromotion = false; });
          evictIdle(); render();
        }}
        onLocalSubmissionStateChange={next => {
          const prev = session.submission;
          const wasActive = Boolean(prev.active);
          const nowActive = Boolean(next.active);
          const settlementVersion = wasActive && !nowActive ? prev.settlementVersion + 1 : prev.settlementVersion;
          const sameUnresolved = prev.unresolvedSubmissions.length === next.unresolvedSubmissions.length
            && prev.unresolvedSubmissions.every((item, index) => {
              const other = next.unresolvedSubmissions[index];
              return other !== undefined
                && item.clientKey === other.clientKey
                && item.jobId === other.jobId
                && item.reason === other.reason;
            });
          const unchanged = wasActive === nowActive
            && (prev.active?.stopping ?? false) === (next.active?.stopping ?? false)
            && sameUnresolved
            && settlementVersion === prev.settlementVersion;
          if (unchanged) return;
          session.submission = {
            active: next.active,
            unresolvedSubmissions: next.unresolvedSubmissions,
            clearUnresolvedSubmission: next.clearUnresolvedSubmission,
            settlementVersion,
          };
          notifySubmissionListeners();
        }}
        onConversationReady={id => {
          const collision = [...sessions.current.values()].find(other => other !== session && other.conversationId === id);
          if (collision) {
            // Its editor was blocked while the new identity was unresolved. Preserve the
            // original in-flight chat, and transfer only the authorized view's display slots.
            collision.mounts.forEach(mount => { mount.owner = session; });
            session.mounts = [...session.mounts, ...collision.mounts].sort((left, right) => left.order - right.order);
            collision.mounts = [];
            sessions.current.delete(collision.key);
            collision.container.remove();
            position(session);
          }
          session.conversationId = id; notifySubmissionListeners(); render();
          // A late creation may finish in the parked chat after a different route opened.
          const visible = session.mounts.at(-1);
          if (visible && !visible.companion) visible.props?.onConversationReady?.(id);
        }} /></div></div>, session.container, session.key);
    })}
  </ConversationHost.Provider>;
}

/** Only ordinary chat is hosted. Canonical task/attempt sessions retain their own strict binding. */
export function ConversationSurface(props: AssistantViewProps) {
  const host = useContext(ConversationHost);
  if (!host || props.learningAttempt || props.studyContext || props.studyContextError) return <AssistantView {...props} />;
  return <HostedConversationSurface host={host} view={props} />;
}
function HostedConversationSurface({ host, view }: { host: Host; view: AssistantViewProps }) {
  const target = useRef<HTMLDivElement>(null);
  const instance = useId();
  const key = view.initialConversationId ? `conversation:${view.initialConversationId}` : `start:${instance}:${host.freshRevision}`;
  const initial = useRef(view);
  initial.current = view;
  const latestPropsRef = useRef(view);
  latestPropsRef.current = view;
  useLayoutEffect(() => target.current ? host.mount(key, latestPropsRef.current, target.current, false, latestPropsRef) : undefined, [host.mount, key]);
  useLayoutEffect(() => host.updateStart(key, view.start), [host.updateStart, key, view.start]);
  const prevDisabledRef = useRef(Boolean(view.interactionDisabled));
  useLayoutEffect(() => {
    const nextDisabled = Boolean(view.interactionDisabled);
    if (prevDisabledRef.current !== nextDisabled) {
      prevDisabledRef.current = nextDisabled;
      host.notifyMountPropsChange();
    }
  }, [host.notifyMountPropsChange, view.interactionDisabled]);
  return <div ref={target} className="h-full min-h-0 w-full" data-conversation-surface="true" />;
}

/** No implicit recent-chat fallback. Unknown ids are restored through the normal authorized server APIs. */
export function OriginalConversationSlot({ conversationId, className = "" }: { conversationId?: string | null; className?: string }) {
  const host = useContext(ConversationHost);
  if (!conversationId) return null;
  if (!validConversationId(conversationId)) return <p role="alert" className="text-xs text-danger">原对话链接无效，请从对话历史重新打开。</p>;
  if (!host) return <div className={className}><AssistantView initialConversationId={conversationId} companion /></div>;
  return <HostedOriginalConversation host={host} conversationId={conversationId} className={className} />;
}
function HostedOriginalConversation({ host, conversationId, className }: { host: Host; conversationId: string; className: string }) {
  const target = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => target.current ? host.mount(`conversation:${conversationId}`, { initialConversationId: conversationId }, target.current, true) : undefined, [host.mount, conversationId]);
  return <div ref={target} className={`h-full min-h-0 w-full ${className}`} data-original-conversation={conversationId} />;
}
