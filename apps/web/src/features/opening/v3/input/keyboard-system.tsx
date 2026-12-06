"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

const SAFARI_IME_RACE_WINDOW_MS = 100;

export enum EscapePriority {
  WORKBENCH_OR_FOCUS_MODE = 100,
  OVERLAY_MODAL_OR_SHEET = 200,
  ACTIVE_AI_STREAM = 300,
  RECORDING_OR_DIRTY_FORM = 400,
  INLINE_POPOVER_OR_MENU = 500,
  IME_COMPOSING = 600,
}

export type ShortcutScope = "global" | "review" | "stream" | "workbench";

export type ShortcutBinding = {
  id: string;
  /** Normalized combo, e.g. "mod+k", "mod+.", "space", "1" */
  combo: string;
  scope: ShortcutScope;
  allowInInput?: boolean;
  enabled?: boolean;
  handler: (event: KeyboardEvent) => void;
};

export type EscapeLayerHandler = () => unknown;

type EscapeLayerEntry = {
  id: string;
  priority: EscapePriority;
  order: number;
  handler: EscapeLayerHandler;
};

type ShortcutRegistryValue = {
  registerEscape: (id: string, priority: EscapePriority, handler: EscapeLayerHandler) => () => void;
  registerShortcut: (binding: ShortcutBinding) => () => void;
};

const ShortcutRegistryContext = createContext<ShortcutRegistryValue | null>(null);

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.getAttribute("role") === "textbox";
}

export function isNativeImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing === true || event.keyCode === 229;
}

function normalizeCombo(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (event.metaKey || event.ctrlKey) parts.push("mod");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  const key = event.key === " " ? "space" : event.key.toLowerCase();
  parts.push(key);
  return parts.join("+");
}

/**
 * Safari 100ms IME composition guard:
 * On macOS/iOS Safari, pressing Enter to confirm CJK candidates fires `compositionend`
 * right before `keydown(Enter)`, so `isComposing` is already false during `keydown`.
 */
export function useImeSafeComposition() {
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);

  const onCompositionStart = useCallback(() => {
    isComposingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(() => {
    isComposingRef.current = false;
    lastCompositionEndAtRef.current =
      typeof performance !== "undefined" ? performance.now() : Date.now();
  }, []);

  const isImeBusy = useCallback((event: ReactKeyboardEvent | KeyboardEvent): boolean => {
    const native = "nativeEvent" in event ? event.nativeEvent : event;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const withinSafariGrace =
      lastCompositionEndAtRef.current > 0 &&
      now - lastCompositionEndAtRef.current < SAFARI_IME_RACE_WINDOW_MS;
    return (
      native.isComposing === true ||
      native.keyCode === 229 ||
      isComposingRef.current ||
      withinSafariGrace
    );
  }, []);

  return { onCompositionStart, onCompositionEnd, isImeBusy };
}

/**
 * Global Single Shortcut & 6-Level Escape Registry.
 * Guarantees one Escape keypress only consumes the highest-priority active layer (LIFO tie-break)
 * and never triggers while CJK IME is composing.
 */
export function ShortcutRegistryProvider({ children }: { children: ReactNode }) {
  const escapeLayersRef = useRef<Map<string, EscapeLayerEntry>>(new Map());
  const shortcutsRef = useRef<Map<string, ShortcutBinding>>(new Map());
  const orderCounterRef = useRef(0);
  const lastGlobalCompositionEndRef = useRef(0);

  const registerEscape = useCallback(
    (id: string, priority: EscapePriority, handler: EscapeLayerHandler) => {
      orderCounterRef.current += 1;
      escapeLayersRef.current.set(id, {
        id,
        priority,
        order: orderCounterRef.current,
        handler,
      });
      return () => {
        escapeLayersRef.current.delete(id);
      };
    },
    [],
  );

  const registerShortcut = useCallback((binding: ShortcutBinding) => {
    shortcutsRef.current.set(binding.id, binding);
    return () => {
      shortcutsRef.current.delete(binding.id);
    };
  }, []);

  useEffect(() => {
    const handledEvents = new WeakSet<Event>();
    const onCompEnd = () => {
      lastGlobalCompositionEndRef.current =
        typeof performance !== "undefined" ? performance.now() : Date.now();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      if (event.defaultPrevented) return;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const withinGrace =
        lastGlobalCompositionEndRef.current > 0 &&
        now - lastGlobalCompositionEndRef.current < SAFARI_IME_RACE_WINDOW_MS;
      if (isNativeImeComposing(event) || withinGrace) return;

      if (event.key === "Escape") {
        const layers = Array.from(escapeLayersRef.current.values());
        if (layers.length === 0) return;
        layers.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.order - a.order));
        for (const layer of layers) {
          const result = layer.handler();
          if (result !== false) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        return;
      }

      const combo = normalizeCombo(event);
      const editable = isEditableTarget(event.target);
      for (const binding of shortcutsRef.current.values()) {
        if (binding.enabled === false) continue;
        if (binding.combo.toLowerCase() !== combo) continue;
        if (editable && !binding.allowInInput) continue;
        event.preventDefault();
        binding.handler(event);
        return;
      }
    };

    window.addEventListener("compositionend", onCompEnd, true);
    document.addEventListener("compositionend", onCompEnd, true);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("compositionend", onCompEnd, true);
      document.removeEventListener("compositionend", onCompEnd, true);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const value = useMemo(
    () => ({ registerEscape, registerShortcut }),
    [registerEscape, registerShortcut],
  );

  return (
    <ShortcutRegistryContext.Provider value={value}>
      {children}
    </ShortcutRegistryContext.Provider>
  );
}

/**
 * Registers an Escape handler at the specified priority layer.
 * Falls back cleanly to a standalone listener if rendered outside ShortcutRegistryProvider (e.g., isolated unit tests).
 */
export function useEscapeLayer(
  priority: EscapePriority,
  enabled: boolean,
  onEscape: EscapeLayerHandler,
) {
  const ctx = useContext(ShortcutRegistryContext);
  const id = useId();
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;

  useEffect(() => {
    if (!enabled) return;
    if (ctx) {
      return ctx.registerEscape(id, priority, () => handlerRef.current());
    }
    const handledEvents = new WeakSet<Event>();
    const fallback = (event: KeyboardEvent) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      if (event.key !== "Escape" || event.defaultPrevented || isNativeImeComposing(event)) return;
      const result = handlerRef.current();
      if (result !== false) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", fallback);
    document.addEventListener("keydown", fallback);
    return () => {
      window.removeEventListener("keydown", fallback);
      document.removeEventListener("keydown", fallback);
    };
  }, [ctx, enabled, id, priority]);
}

export function useShortcut(binding: Omit<ShortcutBinding, "id"> & { id?: string }) {
  const ctx = useContext(ShortcutRegistryContext);
  const autoId = useId();
  const id = binding.id ?? autoId;
  const handlerRef = useRef(binding.handler);
  handlerRef.current = binding.handler;
  const { combo, scope, allowInInput = false, enabled = true } = binding;

  useEffect(() => {
    if (!enabled) return;
    if (ctx) {
      return ctx.registerShortcut({
        id,
        combo,
        scope,
        allowInInput,
        enabled,
        handler: event => handlerRef.current(event),
      });
    }
    const handledEvents = new WeakSet<Event>();
    const fallback = (event: KeyboardEvent) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      if (event.defaultPrevented || isNativeImeComposing(event)) return;
      if (normalizeCombo(event) !== combo.toLowerCase()) return;
      if (isEditableTarget(event.target) && !allowInInput) return;
      event.preventDefault();
      handlerRef.current(event);
    };
    window.addEventListener("keydown", fallback);
    document.addEventListener("keydown", fallback);
    return () => {
      window.removeEventListener("keydown", fallback);
      document.removeEventListener("keydown", fallback);
    };
  }, [allowInInput, combo, ctx, enabled, id, scope]);
}

/**
 * Saves activeElement when an overlay opens and restores focus reliably when it closes.
 * Pairs with React 19 native `inert={isOpen}` on the main content container.
 */
export function useOverlayFocusGuard(options: {
  isOpen: boolean;
  overlayRef: RefObject<HTMLElement | null>;
  fallbackFocusSelector?: string;
}) {
  const { isOpen, overlayRef, fallbackFocusSelector = "main h1, main h2, main" } = options;
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requestAnimationFrame(() => {
        const container = overlayRef.current;
        if (!container) return;
        const firstFocusable = container.querySelector<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        (firstFocusable ?? container).focus();
      });
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      requestAnimationFrame(() => {
        if (target && document.contains(target)) {
          target.focus();
          return;
        }
        const fallback = document.querySelector<HTMLElement>(fallbackFocusSelector);
        if (fallback) {
          if (!fallback.hasAttribute("tabindex")) fallback.setAttribute("tabindex", "-1");
          fallback.focus();
        }
      });
    }
  }, [fallbackFocusSelector, isOpen, overlayRef]);
}
