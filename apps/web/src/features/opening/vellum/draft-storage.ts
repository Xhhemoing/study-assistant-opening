"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type VellumDraftPayload = {
  text: string;
  ts: number;
};

export const DRAFT_KEY_PREFIX = "vellum:draft:";
const DEFAULT_EVICT_COUNT = 5;

/**
 * Safely executes any Storage interaction (getItem/setItem/removeItem/key/length),
 * shielding restricted/incognito browsers from SecurityError or QuotaExceededError.
 */
export function withSafeStorage<T>(
  storage: Storage | null | undefined,
  fn: (store: Storage) => T,
  fallback: T,
): T {
  try {
    const resolved =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!resolved) return fallback;
    return fn(resolved);
  } catch {
    return fallback;
  }
}

function parseDraftPayload(raw: string | null): VellumDraftPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as { text?: unknown }).text === "string" &&
      typeof (parsed as { ts?: unknown }).ts === "number" &&
      Number.isFinite((parsed as { ts: number }).ts)
    ) {
      return { text: (parsed as { text: string }).text, ts: (parsed as { ts: number }).ts };
    }
    return null;
  } catch {
    return null;
  }
}

function evictOldestVellumDrafts(store: Storage, count: number, excludeKey?: string): void {
  const entries: Array<{ key: string; ts: number }> = [];
  const total = store.length;
  for (let i = 0; i < total; i += 1) {
    const key = store.key(i);
    if (!key || !key.startsWith(DRAFT_KEY_PREFIX) || key === excludeKey) continue;
    const parsed = parseDraftPayload(store.getItem(key));
    entries.push({ key, ts: parsed ? parsed.ts : Number.NEGATIVE_INFINITY });
  }
  entries.sort((a, b) => a.ts - b.ts);
  for (const item of entries.slice(0, count)) {
    store.removeItem(item.key);
  }
}

/**
 * 10-line LWW localStorage draft writer:
 * - Blank text releases quota via removeItem.
 * - QuotaExceededError evicts the oldest 5 `vellum:draft:*` entries (preserving non-draft keys) and retries once.
 */
export function saveVellumDraft(
  key: string,
  text: string,
  storage?: Storage,
  now?: number,
): void {
  const fullKey = `${DRAFT_KEY_PREFIX}${key}`;
  withSafeStorage(storage, (s) => {
    if (text.trim() === "") { s.removeItem(fullKey); return; }
    const payload = JSON.stringify({ text, ts: now ?? Date.now() });
    try {
      s.setItem(fullKey, payload);
    } catch {
      evictOldestVellumDrafts(s, DEFAULT_EVICT_COUNT, fullKey);
      try { s.setItem(fullKey, payload); } catch { /* Best-effort self-heal without modal interruption. */ }
    }
  }, undefined);
}

export function readVellumDraft(key: string, storage?: Storage): VellumDraftPayload | null {
  const fullKey = `${DRAFT_KEY_PREFIX}${key}`;
  return withSafeStorage(storage, (s) => parseDraftPayload(s.getItem(fullKey)), null);
}

export function clearVellumDraft(key: string, storage?: Storage): void {
  const fullKey = `${DRAFT_KEY_PREFIX}${key}`;
  withSafeStorage(storage, (s) => {
    s.removeItem(fullKey);
  }, undefined);
}

export function useDebouncedVellumDraft(
  key: string,
  value: string,
  delayMs = 800,
  storage?: Storage,
): {
  restored: VellumDraftPayload | null;
  dismissRestored: () => void;
  flush: () => void;
} {
  const [restored, setRestored] = useState<VellumDraftPayload | null>(() => {
    const existing = readVellumDraft(key, storage);
    return existing && existing.text.trim() !== "" ? existing : null;
  });

  const keyRef = useRef(key);
  const valueRef = useRef(value);
  const storageRef = useRef(storage);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const initialMountRef = useRef(true);
  const lastMountedKeyRef = useRef(key);
  const lastInitialValueRef = useRef(value);

  keyRef.current = key;
  valueRef.current = value;
  storageRef.current = storage;

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    saveVellumDraft(keyRef.current, valueRef.current, storageRef.current);
  }, []);

  // Reload restored snapshot when the draft key changes.
  useEffect(() => {
    if (lastMountedKeyRef.current === key) return;
    flush();
    lastMountedKeyRef.current = key;
    lastInitialValueRef.current = value;
    initialMountRef.current = true;
    const existing = readVellumDraft(key, storage);
    setRestored(existing && existing.text.trim() !== "" ? existing : null);
  }, [flush, key, storage, value]);

  // Schedule 800ms debounced LWW save only after value changes (or non-empty initial value).
  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
      if (value === lastInitialValueRef.current && value.trim() === "") {
        return;
      }
      if (value === lastInitialValueRef.current && restored && restored.text === value) {
        return;
      }
    }

    dirtyRef.current = true;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      dirtyRef.current = false;
      saveVellumDraft(keyRef.current, valueRef.current, storageRef.current);
    }, delayMs);

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [delayMs, key, restored, value]);

  // Flush on page hide and component unmount so fast refreshes never lose pending drafts.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        flush();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      flush();
    };
  }, [flush]);

  const dismissRestored = useCallback(() => {
    setRestored(null);
  }, []);

  return { restored, dismissRestored, flush };
}
