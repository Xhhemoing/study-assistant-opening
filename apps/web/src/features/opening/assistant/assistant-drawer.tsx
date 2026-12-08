"use client";

import { Drawer } from "@aistudy/ui";
import type { LearningAttempt } from "@aistudy/contracts";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Maximize2, Minimize2, Plus, SquareArrowOutUpRight, X } from "lucide-react";
import { TransitionLink } from "../v3/motion/view-transition";
import { AssistantSession } from "./assistant-session";
import { ASSISTANT_OPEN_EVENT, assistantEntry, isStudySurface, sameStudyItem, type AssistantEntry, type AssistantPromptRequest } from "./assistant-entry";
import { useCurrentStudyContext } from "./current-study-context";
import { studyConversationHref, studyConversationIdentity } from "./study-conversation-context";
import { validConversationId } from "./conversation-links";

type DrawerEntry = AssistantEntry & { learningAttempt?: LearningAttempt; originPath?: string };

/** Each explicit context keeps its own mounted conversation, including temporary drafts and pending requests. */
export function AssistantDrawer() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [openContextKey, setOpenContextKey] = useState("");
  const binding = useCurrentStudyContext();
  const [entries, setEntries] = useState<DrawerEntry[]>([]);
  const [active, setActive] = useState("");
  const [resumeChecks, setResumeChecks] = useState<Record<string, number>>({});
  const [conversations, setConversations] = useState<Record<string, string | null>>({});
  // 宽版 = 对话页：从「助理」入口打开时默认展开，偏好记在本机。
  const [wide, setWide] = useState(false);
  const toggleWide = useCallback(() => setWide(current => { const next = !current; try { window.localStorage.setItem("aistudy:assistant-wide", next ? "1" : "0"); } catch { /* 存储不可用时只影响本次 */ } return next; }), []);
  const bound = binding?.pathname === pathname ? binding : null;
  const studySurface = Boolean(bound) || isStudySurface(pathname);
  const questionBlocked = Boolean(bound && (bound.blockedReason || (bound.isQuestion && !bound.learningAttempt)));
  const activeEntry = entries.find(entry => entry.key === active);
  const questionMismatch = Boolean(bound?.isQuestion && activeEntry && !sameStudyItem(activeEntry.context, bound.context));
  const questionProtected = questionBlocked || questionMismatch;
  const boundKey = bound ? `${studyConversationIdentity(bound.context)}:${bound.isQuestion}:${bound.blockedReason ?? ""}:${bound.learningAttempt?.id ?? ""}` : null;
  const contextKey = JSON.stringify([pathname, boundKey]);
  const contextChanged = Boolean(openContextKey && openContextKey !== contextKey);
  const visible = open && (!contextChanged || !questionProtected);
  const currentCourseId = /^\/opening\/courses\/([0-9a-f-]{36})(?:\/|$)/.exec(pathname)?.[1] ?? null;
  const currentPageHref = bound
    ? studyConversationHref(bound.context)
    : currentCourseId
      ? `/opening/assistant?courseId=${currentCourseId}`
      : "/opening/assistant";
  const launch = useCallback((href?: string, promptRequest?: AssistantPromptRequest) => {
    setOpenContextKey(contextKey);
    // A toolbar reopen returns to the active session when no explicit target/prompt is passed.
    if (!href && active && !studySurface && !promptRequest) {
      setResumeChecks(current => ({ ...current, [active]: (current[active] ?? 0) + 1 }));
      setOpen(true); return;
    }
    const next: DrawerEntry = {
      ...assistantEntry(href ?? (bound ? studyConversationHref(bound.context) : "/opening/assistant"), pathname),
      originPath: pathname,
    };
    const matching = bound && sameStudyItem(next.context, bound.context);
    // 只有当前确实是一道尚未开始的题（或题目明确不可提问）才拦下；讲解、示范、页面加载中都按课程背景直接提问。
    if (studySurface && (questionBlocked || (bound?.isQuestion && !matching))) {
      next.error = bound?.blockedReason || "先开始这道题，再围绕它提问。帮助会关联本次作答。";
      next.key += `:${next.error}`;
    } else if (matching && bound.learningAttempt) next.learningAttempt = bound.learningAttempt;
    if (promptRequest) next.promptRequest = promptRequest;
    setEntries(current => current.some(entry => entry.key === next.key)
      ? current.map(entry => entry.key === next.key && promptRequest ? { ...entry, promptRequest, originPath: pathname } : entry)
      : [...current, next]);
    setActive(next.key);
    if (!next.conversation && !next.fresh) setResumeChecks(current => ({ ...current, [next.key]: (current[next.key] ?? 0) + 1 }));
    setOpen(true);
  }, [active, pathname, bound, studySurface, questionBlocked, contextKey]);
  // Protected questions (unsubmitted or mismatched active question) always close an open prior session immediately;
  // otherwise an open drawer silently follows the current page context without nagging drift banners.
  useEffect(() => {
    if (!open || !contextChanged) return;
    if (questionProtected) {
      setOpen(false);
      return;
    }
    launch(currentPageHref);
  }, [open, questionProtected, contextChanged, launch, currentPageHref]);
  useEffect(() => {
    const openEvent = (event: Event) => {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      let href: string | undefined;
      let promptRequest: AssistantPromptRequest | undefined;
      if (typeof detail === "string") href = detail;
      else if (detail && typeof detail === "object" && "href" in detail && typeof detail.href === "string"
        && "promptRequest" in detail && detail.promptRequest && typeof detail.promptRequest === "object"
        && "id" in detail.promptRequest && typeof detail.promptRequest.id === "string"
        && "text" in detail.promptRequest && typeof detail.promptRequest.text === "string" && detail.promptRequest.text.trim()) {
        href = detail.href;
        promptRequest = {
          id: detail.promptRequest.id,
          text: detail.promptRequest.text,
          ...("autoSend" in detail.promptRequest && typeof detail.promptRequest.autoSend === "boolean"
            ? { autoSend: detail.promptRequest.autoSend }
            : {}),
        };
      } else return;
      if (typeof href !== "string" || href === "/opening/assistant") {
        let stored: string | null = null;
        try { stored = window.localStorage.getItem("aistudy:assistant-wide"); } catch { stored = null; }
        setWide(stored !== "0");
      }
      launch(href !== "/opening/assistant" ? href : undefined, promptRequest);
    };
    window.addEventListener(ASSISTANT_OPEN_EVENT, openEvent);
    return () => {
      window.removeEventListener(ASSISTANT_OPEN_EVENT, openEvent);
    };
  }, [launch]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey
        || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "j"
        || document.querySelector('dialog[open]:not([data-study-companion]),[role="dialog"]')) return;
      event.preventDefault(); launch();
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [launch]);
  const switchToCurrentPage = useCallback(() => {
    launch(currentPageHref);
  }, [launch, currentPageHref]);
  const startNewChat = useCallback(() => {
    setOpenContextKey(contextKey);
    const base = assistantEntry(currentPageHref, pathname);
    const freshKey = `${base.key}:new:${Date.now()}`;
    const next: DrawerEntry = { ...base, key: freshKey, conversation: null, fresh: true, originPath: pathname };
    setEntries(current => [...current, next]);
    setActive(freshKey);
    setOpen(true);
  }, [contextKey, currentPageHref, pathname]);
  const conversationId = activeEntry && Object.hasOwn(conversations, activeEntry.key) ? conversations[activeEntry.key] : activeEntry?.conversation;
  const fullPage = new URL(activeEntry?.context ? studyConversationHref(activeEntry.context) : "/opening/assistant", "https://study.invalid");
  fullPage.pathname = "/opening/agent";
  if (conversationId && validConversationId(conversationId)) fullPage.searchParams.set("conversation", conversationId);
  if (activeEntry?.error) fullPage.searchParams.set("contextError", "1");
  const fullPageHref = `${fullPage.pathname}${fullPage.search}`;
  return <Drawer open={visible} onClose={() => setOpen(false)} title="学习助手" keepMounted className={wide ? "sm:w-[min(760px,calc(100vw-1rem))]!" : ""} contentClassName="flex min-h-0 flex-1 flex-col p-0">
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/70 bg-surface-2/40 px-3.5 py-2 text-xs text-text-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {!studySurface ? (
          <button
            type="button"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-text-2 transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            aria-label="新对话"
            title="开启新对话"
            onClick={startNewChat}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className="hidden size-8 shrink-0 items-center justify-center rounded-lg text-text-2 transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 sm:inline-flex" aria-pressed={wide} aria-label={wide ? "收窄对话" : "展开为对话页"} title={wide ? "收窄对话" : "展开为对话页"} onClick={toggleWide}>{wide ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}</button>
        <TransitionLink href={fullPageHref} onClick={() => setOpen(false)} className="hidden size-8 shrink-0 items-center justify-center rounded-lg text-text-2 transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 sm:inline-flex" aria-label="在助理全页中打开" title="在助理全页中打开（会话列表、待确认产出）"><SquareArrowOutUpRight size={14} aria-hidden="true" /></TransitionLink>
        {activeEntry?.context ? (
          <span data-context-chip="bound" className="inline-flex min-h-7 max-w-full min-w-0 items-center gap-1 rounded-pill border border-line bg-surface pl-2.5 pr-1 text-xs font-medium text-text">
            <span className="truncate">{activeEntry.label}</span>
            {!studySurface ? (
              <button
                type="button"
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-text-3 transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                aria-label="移除提问背景"
                title="移除提问背景，切换为自由提问"
                onClick={() => launch("/opening/assistant?context=none")}
              >
                <X size={12} aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ) : (
          <span data-context-chip="free" className="inline-flex min-h-7 min-w-0 items-center gap-1.5">
            <span className="inline-flex min-h-7 items-center rounded-pill border border-line/80 bg-surface/75 px-2.5 text-xs font-medium text-text-2">
              {activeEntry?.label ?? "自由提问"}
            </span>
            {!studySurface && currentCourseId ? (
              <button
                type="button"
                className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-pill border border-accent/25 bg-accent-soft px-2.5 text-xs font-medium text-accent transition-colors hover:border-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                onClick={switchToCurrentPage}
              >
                <Plus size={12} aria-hidden="true" />
                绑定当前页
              </button>
            ) : null}
          </span>
        )}
      </div>
    </div>
    {entries.length > 1 && !studySurface ? <div aria-label="切换本次提问" className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line/70 bg-surface-2/25 px-3.5 py-2 text-xs text-text-2" role="group">
      <span className="shrink-0 text-text-3">本次提问</span>
      {entries.map((entry, index) => <button
        aria-pressed={entry.key === active}
        className={`inline-flex min-h-7 max-w-[18rem] shrink-0 items-center gap-1 rounded-pill border px-2.5 transition-colors duration-150 ease-standard motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${entry.key === active ? "border-accent/30 bg-accent-soft font-medium text-accent" : "border-line bg-surface text-text-2 hover:border-line-strong hover:text-text"}`}
        key={entry.key}
        onClick={() => setActive(entry.key)}
        title={entry.label}
        type="button"
      ><span className="shrink-0 tabular-nums text-text-3">{index + 1}</span><span className="min-w-0 truncate">{entry.label}</span></button>)}
    </div> : null}
    {entries.map(entry => <div key={entry.key} hidden={entry.key !== active} inert={entry.key !== active} className={entry.key === active ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
      <AssistantSession entry={entry} interactionDisabled={!visible || entry.key !== active} implicitResumeVersion={!entry.conversation && !entry.fresh ? resumeChecks[entry.key] : undefined}
        onConversationChange={id => setConversations(current => current[entry.key] === id ? current : { ...current, [entry.key]: id })} />
    </div>)}
  </Drawer>;
}
