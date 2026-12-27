"use client";

import { createContext, useContext } from "react";
import { getVerifiedSessionNamespace } from "../../auth/session-identity";
import { validConversationId } from "../assistant/conversation-links";
import { parseCourseStudyPracticeEntry } from "../courses/course-study-query";

export type ActiveOpeningContext = {
  courseId?: string;
  sourceId?: string;
  studyHref?: string;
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

// Rebuild the receiver's location, never replay an entire URL or the "after" action.
function studyLocation(courseId: string, href: string): string | undefined {
  const base = `/opening/courses/${courseId}/study`;
  const [path, search] = href.split("#", 1)[0]!.split(/\?(.*)/, 2);
  const span = path === `${base}/span`;
  if (path !== base && !span && path !== `${base}/matrix`) return;
  const input = new URLSearchParams(search);
  const query = new URLSearchParams();
  const ids = span ? ["lesson", "retest"] : path === base ? ["activity", "task", "retest", "block", "sourceId"] : [];
  const fields = path === base ? ["mode", "exercise", "variant", "sourceVersion", "skillLabel", "requirementKey", "contentVersion"] : [];
  for (const [name, value] of input) {
    if (name !== "conversation" && !ids.includes(name) && !fields.includes(name)) continue;
    if (query.has(name) || (!fields.includes(name) && !isValidContextUuid(value))) return;
    query.set(name, value);
  }
  if (path === base) {
    if (input.has("after") || !["activity", "task", "retest", "mode"].some(key => query.has(key))) return;
    if (query.has("sourceVersion") && !query.has("sourceId")) return;
    if (parseCourseStudyPracticeEntry(Object.fromEntries(query)).practiceEntryError) return;
    if (query.has("block") || query.has("contentVersion")) {
      if (!query.has("activity") || !query.has("block") || !/^[1-9]\d*$/.test(query.get("contentVersion") ?? "")) return;
    }
  }
  return query.size ? `${path}?${query}` : path;
}

export function extractActiveOpeningContext(
  pathname: string,
  searchParams: URLSearchParams,
  studyReturnTo?: string,
): ActiveOpeningContext {
  const result: ActiveOpeningContext = {};
  const courseMatch = /^\/opening\/courses\/([^/]+)(?:\/|$)/.exec(pathname);
  const pathCourse = courseMatch?.[1];
  if (pathCourse && pathCourse !== "new" && pathCourse !== "cartridges" && isValidContextUuid(pathCourse)) {
    result.courseId = pathCourse;
    if (/\/study(?:\/(?:span|matrix))?$/.test(pathname)) {
      const live = studyReturnTo && studyReturnTo.split("?")[0] === pathname ? studyLocation(pathCourse, studyReturnTo) : undefined;
      result.studyHref = live ?? studyLocation(pathCourse, `${pathname}?${searchParams}`);
      // Keep the task's admission checks even when the live unit adds a block anchor.
      if (live && searchParams.has("task")) {
        const url = new URL(live, "https://study.invalid");
        if (url.searchParams.has("activity") || url.searchParams.has("retest")) {
          url.searchParams.set("task", searchParams.get("task")!);
          result.studyHref = studyLocation(pathCourse, url.pathname + url.search);
        }
      }
    }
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
  const sameCourse = courseId === prev.courseId;
  const sourceId = next.sourceId ?? (sameCourse ? prev.sourceId : undefined);
  const studyHref = "studyHref" in next ? next.studyHref : sameCourse ? prev.studyHref : undefined;
  if (sameCourse && sourceId === prev.sourceId && studyHref === prev.studyHref) return prev;
  return {
    ...(courseId ? { courseId } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(studyHref ? { studyHref } : {}),
  };
}

export function readStoredActiveContext(namespace?: string | null): ActiveOpeningContext {
  if (typeof window === "undefined") return {};
  const key = activeOpeningContextStorageKey(namespace);
  if (!key) return {};
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { courseId?: unknown; sourceId?: unknown; studyHref?: unknown };
    const result: ActiveOpeningContext = {};
    if (typeof parsed.courseId === "string" && isValidContextUuid(parsed.courseId)) {
      result.courseId = parsed.courseId;
      if (typeof parsed.studyHref === "string") {
        const href = studyLocation(parsed.courseId, parsed.studyHref);
        if (href) result.studyHref = href;
      }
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
  if (baseHref === "/opening/library" && context.courseId) {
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
