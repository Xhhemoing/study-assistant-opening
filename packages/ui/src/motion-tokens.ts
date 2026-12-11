/**
 * V11 Kyoto Warm Xuan motion & palette tokens (sole authorized raw-hex source per DESIGN.md).
 * Pure TypeScript, SSR-safe, zero external animation runtime dependencies.
 */

export const V11_TOKENS = {
  paper: { base: "#F6F3EB", float: "#FAF9F5", well: "#EDE9DF" },
  ink: {
    user: "#181A19",
    ai: "#5B605D",
    aiBorder: "#8A908C",
    verified: "#2D6A4F",
    cinnabar: "#C84B31",
  },
} as const;

/** Near-critically damped spring (k=380, c=34, m=0.9, zeta≈0.95) for Shoji translation. */
export const SHOJI_SPRING_EASING =
  "linear(0, 0.092 5%, 0.288 12%, 0.542 21%, 0.751 31%, 0.887 42%, 0.956 54%, 0.986 67%, 0.997 82%, 1)";

/** Crisp damped press curve for bamboo-green solid seal confirmation. */
export const SEAL_STAMP_EASING =
  "linear(0, 0.412 14%, 0.835 32%, 1.028 52%, 1.006 74%, 1)";

export const MOTION_TIMING = {
  shojiEnterMs: 240,
  shojiExitMs: 160,
  contentDelayMs: 45,
  sealStampMs: 160,
  freqWindowMs: 3000,
  freqSkipMs: 40,
} as const;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/**
 * Frequency-adaptive duration: collapses repeat toggles within 3s to 40ms
 * so high-frequency keyboard/study muscle memory is never slowed down.
 */
export function resolveAdaptiveDuration(
  lastTriggerRef: { current: number },
  normalMs: number,
  now: number = Date.now(),
): number {
  if (prefersReducedMotion()) {
    lastTriggerRef.current = now;
    return 0;
  }
  const prev = lastTriggerRef.current;
  lastTriggerRef.current = now;
  return prev > 0 && now - prev <= MOTION_TIMING.freqWindowMs ? MOTION_TIMING.freqSkipMs : normalMs;
}

/** Transient rAF-coalesced signal for zero-re-render pointer scrubbing. */
export function createRafSignal<T>(initial: T, commitToDom: (value: T) => void) {
  let current = initial;
  let rafId: number | null = null;
  let scheduled = false;
  return {
    get: () => current,
    set(next: T) {
      current = next;
      if (typeof requestAnimationFrame === "undefined") {
        commitToDom(current);
        return;
      }
      if (!scheduled) {
        scheduled = true;
        rafId = requestAnimationFrame(() => {
          scheduled = false;
          rafId = null;
          commitToDom(current);
        });
      }
    },
    cancel() {
      if (rafId !== null && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(rafId);
      }
      scheduled = false;
      rafId = null;
    },
  };
}
