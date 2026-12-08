"use client";

import { useEffect, useRef } from "react";

export const VELLUM_SINGLE_KEY_SHORTCUTS = [
  "F",
  "L",
  "J",
  "K",
  "B",
  "E",
  "R",
  "A",
] as const;

export type VellumSingleKey = (typeof VELLUM_SINGLE_KEY_SHORTCUTS)[number];

export const SAFARI_IME_GRACE_WINDOW_MS = 100;

const SINGLE_KEY_SET = new Set<string>(VELLUM_SINGLE_KEY_SHORTCUTS);

export type KeyboardEventLike = {
  key: string;
  keyCode?: number;
  which?: number;
  isComposing?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
};

export function isEditableElement(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as Partial<HTMLElement> & {
    closest?: (selector: string) => Element | null;
    getAttribute?: (name: string) => string | null;
  };

  if (el.isContentEditable === true) return true;

  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }

  if (typeof el.getAttribute === "function") {
    const ce = el.getAttribute("contenteditable");
    if (ce !== null && ce.toLowerCase() !== "false") {
      return true;
    }
    const role = el.getAttribute("role");
    if (role === "textbox" || role === "searchbox" || role === "combobox") {
      return true;
    }
  }

  if (typeof el.closest === "function") {
    const editableAncestor = el.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]',
    );
    if (editableAncestor) {
      return true;
    }
  }

  return false;
}

export function isImeComposingEvent(event: KeyboardEventLike): boolean {
  return (
    event.isComposing === true ||
    event.keyCode === 229 ||
    event.which === 229 ||
    event.key === "Process"
  );
}

export function normalizeVellumSingleKey(key: string): VellumSingleKey | null {
  if (typeof key !== "string" || key.length !== 1) return null;
  const upper = key.toUpperCase();
  return SINGLE_KEY_SET.has(upper) ? (upper as VellumSingleKey) : null;
}

export type VellumImeGuard = {
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  isComposingOrInGrace: (event?: KeyboardEventLike) => boolean;
  shouldBlockSingleKey: (event: KeyboardEventLike) => boolean;
  resolveSingleKey: (event: KeyboardEventLike) => VellumSingleKey | null;
  reset: () => void;
};

export function createVellumImeGuard(
  now: () => number = () =>
    typeof performance !== "undefined" ? performance.now() : Date.now(),
): VellumImeGuard {
  let composing = false;
  let lastCompositionEndAt = -Infinity;

  const onCompositionStart = () => {
    composing = true;
  };

  const onCompositionEnd = () => {
    composing = false;
    lastCompositionEndAt = now();
  };

  const isComposingOrInGrace = (event?: KeyboardEventLike): boolean => {
    if (composing) return true;
    if (event && isImeComposingEvent(event)) return true;
    const elapsed = now() - lastCompositionEndAt;
    return elapsed >= 0 && elapsed < SAFARI_IME_GRACE_WINDOW_MS;
  };

  const shouldBlockSingleKey = (event: KeyboardEventLike): boolean => {
    if (event.defaultPrevented) return true;
    if (event.ctrlKey || event.metaKey || event.altKey) return true;
    if (isEditableElement(event.target)) return true;
    if (isComposingOrInGrace(event)) return true;
    return false;
  };

  const resolveSingleKey = (event: KeyboardEventLike): VellumSingleKey | null => {
    const key = normalizeVellumSingleKey(event.key);
    if (!key) return null;
    if (shouldBlockSingleKey(event)) return null;
    return key;
  };

  const reset = () => {
    composing = false;
    lastCompositionEndAt = -Infinity;
  };

  return {
    onCompositionStart,
    onCompositionEnd,
    isComposingOrInGrace,
    shouldBlockSingleKey,
    resolveSingleKey,
    reset,
  };
}

export type UseVellumSingleKeyShortcutsOptions = {
  enabled?: boolean;
  onShortcut?: (key: VellumSingleKey, event: KeyboardEvent) => void;
  onEscape?: (event: KeyboardEvent) => void;
};

export function useVellumSingleKeyShortcuts({
  enabled = true,
  onShortcut,
  onEscape,
}: UseVellumSingleKeyShortcutsOptions): void {
  const onShortcutRef = useRef(onShortcut);
  onShortcutRef.current = onShortcut;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!enabled) return;
    const guard = createVellumImeGuard();

    const handleCompositionStart = () => guard.onCompositionStart();
    const handleCompositionEnd = () => guard.onCompositionEnd();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (guard.isComposingOrInGrace(event)) return;

      if (event.key === "Escape") {
        if (onEscapeRef.current) {
          event.preventDefault();
          onEscapeRef.current(event);
        }
        return;
      }

      const key = guard.resolveSingleKey(event);
      if (key && onShortcutRef.current) {
        event.preventDefault();
        onShortcutRef.current(key, event);
      }
    };

    document.addEventListener("compositionstart", handleCompositionStart, true);
    document.addEventListener("compositionend", handleCompositionEnd, true);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("compositionstart", handleCompositionStart, true);
      document.removeEventListener("compositionend", handleCompositionEnd, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled]);
}
