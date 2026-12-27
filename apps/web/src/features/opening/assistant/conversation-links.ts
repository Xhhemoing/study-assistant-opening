import type { MouseEvent } from "react";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validConversationId = (value: string): boolean => uuid.test(value);

/** Carry only the conversation reference; target ownership is still checked by its read APIs. */
export function conversationObjectHref(href: string, conversationId?: string | null): string {
  if (!conversationId || !validConversationId(conversationId) || !href.startsWith("/") || href.startsWith("//") || href.includes("\\")) return href;
  const url = new URL(href, "https://study.invalid");
  const supported = [
    "/opening/library",
    "/opening/practice",
    "/opening/cards",
    "/opening/review",
    "/opening/sprint",
    "/opening/courses/cartridges",
    "/opening/courses/cartridges/stack-408",
  ].includes(url.pathname)
    || /^\/opening\/library\/[0-9a-f-]{36}$/.test(url.pathname)
    || /^\/opening\/courses\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/study(?:\/span|\/matrix)?|\/exam|\/teachback|\/handouts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/i.test(url.pathname);
  if (!supported || url.origin !== "https://study.invalid") return href;
  url.searchParams.set("conversation", conversationId);
  return `${url.pathname}${url.search}${url.hash}`;
}

export type SuggestionsTab = "suggestions" | "memory" | "import";

export function syncPanelUrl(open: boolean, tab: SuggestionsTab) {
  const url = new URL(window.location.href);
  if (open) {
    url.searchParams.set("panel", "suggestions");
    if (tab !== "suggestions") url.searchParams.set("tab", tab);
    else url.searchParams.delete("tab");
  } else {
    url.searchParams.delete("panel");
    url.searchParams.delete("tab");
  }
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

/** Keep the live editor mounted. Modified clicks still get a resumable link. */
export function suggestionsLink(conversationId?: string | null) {
  const id = conversationId && validConversationId(conversationId) ? conversationId : null;
  return {
    href: "/opening/agent?panel=suggestions" + (id ? "&conversation=" + id : ""),
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const url = new URL(window.location.href);
      if (url.pathname !== "/opening/agent" || url.searchParams.get("conversation") !== id) return;
      event.preventDefault();
      syncPanelUrl(true, "suggestions");
    },
  };
}
