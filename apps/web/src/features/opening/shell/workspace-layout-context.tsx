"use client";

import { createContext, useContext } from "react";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { validConversationId } from "../assistant/conversation-links";

export type ActiveOpeningContext = {
  courseId?: string;
  sourceId?: string;
};

export const ACTIVE_OPENING_CONTEXT_KEY = "aistudy:opening:active-context:v1";

export function isValidContextUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && validConversationId(value);
}

export function activeOpeningContextStorageKey(namespace?: string | null): string | null {
  const resolved = namespace === undefined ? getVerifiedSessionNamespace() : namespace;
  if (!resolved) return null;
  return `${ACTIVE_OPENING_CONTEXT_KEY}:${resolved}`;
}

export function extractActiveOpeningContext(
  pathname: string,
  searchParams: { get(name: string): string | null },
): ActiveOpeningContext {
  const result: ActiveOpeningContext = {};
  const courseMatch = /^\/opening\/courses\/([^/]+)(?:\/|$)/.exec(pathname);
  const pathCourse = courseMatch?.[1];
  if (pathCourse && pathCourse !== "new" && pathCourse !== "cartridges" && isValidContextUuid(pathCourse)) {
    result.courseId = pathCourse;
  } else {
    const queryCourse = searchParams.get("courseId");
    if (isValidContextUuid(queryCourse)) result.courseId = queryCourse;
  }

  const sourceMatch = /^\/opening\/library\/([^/]+)(?:\/|$)/.exec(pathname);
  const pathSource = sourceMatch?.[1];
  if (pathSource && pathSource !== "new" && isValidContextUuid(pathSource)) {
    result.sourceId = pathSource;
  } else {
    const querySource = searchParams.get("sourceId") ?? searchParams.get("source");
    if (isValidContextUuid(querySource)) result.sourceId = querySource;
  }
  return result;
}

export function mergeActiveOpeningContext(
  prev: ActiveOpeningContext,
  next: ActiveOpeningContext,
): ActiveOpeningContext {
  const courseId = next.courseId ?? prev.courseId;
  const sourceId = next.sourceId ?? prev.sourceId;
  if (courseId === prev.courseId && sourceId === prev.sourceId) return prev;
  return {
    ...(courseId ? { courseId } : {}),
    ...(sourceId ? { sourceId } : {}),
  };
}

export function readStoredActiveContext(namespace?: string | null): ActiveOpeningContext {
  if (typeof window === "undefined") return {};
  const key = activeOpeningContextStorageKey(namespace);
  if (!key) return {};
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { courseId?: unknown; sourceId?: unknown };
    const result: ActiveOpeningContext = {};
    if (typeof parsed.courseId === "string" && isValidContextUuid(parsed.courseId)) {
      result.courseId = parsed.courseId;
    }
    if (typeof parsed.sourceId === "string" && isValidContextUuid(parsed.sourceId)) {
      result.sourceId = parsed.sourceId;
    }
    return result;
  } catch {
    return {};
  }
}

export function writeStoredActiveContext(
  context: ActiveOpeningContext,
  namespace?: string | null,
): void {
  if (typeof window === "undefined") return;
  const key = activeOpeningContextStorageKey(namespace);
  if (!key) return;
  try {
    if (!context.courseId && !context.sourceId) {
      window.sessionStorage.removeItem(key);
      return;
    }
    window.sessionStorage.setItem(key, JSON.stringify(context));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearStoredActiveContext(namespace?: string | null): void {
  if (typeof window === "undefined") return;
  const key = activeOpeningContextStorageKey(namespace);
  if (!key) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function buildOpeningNavHref(baseHref: string, context?: ActiveOpeningContext): string {
  if (!context?.courseId && !context?.sourceId) return baseHref;
  if (baseHref === "/opening/agent") {
    const params = new URLSearchParams();
    if (context.courseId) params.set("courseId", context.courseId);
    if (context.sourceId) params.set("source", context.sourceId);
    return params.size ? `/opening/agent?${params.toString()}` : baseHref;
  }
  if ((baseHref === "/opening/library" || baseHref === "/opening/review") && context.courseId) {
    return `${baseHref}?courseId=${encodeURIComponent(context.courseId)}`;
  }
  return baseHref;
}

export type WorkspaceLayout = {
  focusMode: boolean;
  setFocusMode: (next: boolean) => void;
  toggleFocusMode: () => void;
  /** True when a right-side SPLIT_WORKBENCH is open; collapses desktop nav rail to preserve <= 2 columns. */
  workbenchOpen?: boolean;
  setWorkbenchOpen?: (next: boolean) => void;
  /** Session-scoped active course/material context threaded across workspace tabs. */
  activeContext?: ActiveOpeningContext;
  clearActiveContext?: () => void;
};

/** Shell and the mounted learning workspace share the same explicit focus & split-workbench choice. */
export const WorkspaceLayoutContext = createContext<WorkspaceLayout>({
  focusMode: false,
  setFocusMode: () => {},
  toggleFocusMode: () => {},
  workbenchOpen: false,
  setWorkbenchOpen: () => {},
  activeContext: {},
  clearActiveContext: () => {},
});

export function useWorkspaceLayout(): WorkspaceLayout {
  return useContext(WorkspaceLayoutContext);
}
