"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { createSessionFetch } from "../../auth/session-expiry";

const countSchema = z.object({ count: z.number().int().nonnegative() });
export const DueReviewCountContext = createContext<number | null | undefined>(undefined);

/** Metadata only: listing the review queue here would deliver card content and record exposure. */
export function useDueReviewCount(pathname: string): number | null {
  const sharedCount = useContext(DueReviewCountContext);
  const localCount = useReviewCountRequest(pathname, sharedCount === undefined);
  return sharedCount === undefined ? localCount : sharedCount;
}

export function useShellDueReviewCount(pathname: string, initialCount: number | null | undefined): number | null {
  return useReviewCountRequest(pathname, true, initialCount);
}

function useReviewCountRequest(pathname: string, enabled: boolean, initialCount?: number | null): number | null {
  const [count, setCount] = useState(initialCount ?? null);
  const mountedPathnameRef = useRef(pathname);
  useEffect(() => {
    if (initialCount !== undefined) setCount(initialCount);
  }, [initialCount]);
  useEffect(() => {
    if (!enabled) return;
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const response = await createSessionFetch()("/api/reviews/count", { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error("Review count unavailable");
        const body = countSchema.parse(await response.json());
        if (!request.signal.aborted) setCount(body.count);
      } catch {
        if (!request.signal.aborted) setCount(null);
      }
    };
    const pathnameChanged = pathname !== mountedPathnameRef.current;
    mountedPathnameRef.current = pathname;
    if (initialCount === undefined || pathnameChanged) void refresh();
    window.addEventListener("opening:reviews-changed", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller?.abort();
      window.removeEventListener("opening:reviews-changed", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, initialCount, pathname]);
  return count;
}
