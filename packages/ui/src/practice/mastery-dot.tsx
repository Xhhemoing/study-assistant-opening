"use client";

/**
 * Geometric SVG ○ / ● dual-mastery marker:
 * Prevents CJK system fonts (e.g. Microsoft YaHei) from shrinking U+25CB ("○")
 * into a tiny period ("。"), while preserving exact textContent ("○"/"●") for
 * screen readers and DOM assertions via sr-only.
 */
export function MasteryDot({ solid }: { solid: boolean }) {
  return (
    <span className="inline-flex items-center align-[-0.1em]">
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        aria-hidden="true"
        className={solid ? "text-verified" : "text-text"}
      >
        <circle
          cx="6"
          cy="6"
          r="4.6"
          fill={solid ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="1.6"
        />
      </svg>
      <span className="sr-only">{solid ? "●" : "○"}</span>
    </span>
  );
}
