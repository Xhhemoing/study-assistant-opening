"use client";

import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";

/**
 * PrimaryActionHost (Conclusion #10 + 01 §2.2):
 * Guarantees at most 1 solid #1F1E1B primary CTA per active surface/modal layer,
 * and allows 0 in loading, error, pure-reading, or destructive-confirm states.
 */
const PrimaryHostContext = createContext<{ suppressed: boolean }>({ suppressed: false });

export function PrimaryActionLayer({
  suppressed = false,
  children,
}: {
  suppressed?: boolean;
  children: ReactNode;
}) {
  return <PrimaryHostContext.Provider value={{ suppressed }}>{children}</PrimaryHostContext.Provider>;
}

export type PrimaryActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function PrimaryActionButton({
  busy = false,
  disabled,
  className = "",
  children,
  ref,
  ...rest
}: PrimaryActionButtonProps) {
  const { suppressed } = useContext(PrimaryHostContext);
  const isDisabled = Boolean(disabled || busy || suppressed);
  return (
    <button
      ref={ref}
      type="button"
      data-primary-action={isDisabled ? "suppressed" : "active"}
      disabled={isDisabled}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-pill px-5 text-ui-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
        isDisabled
          ? "cursor-not-allowed bg-studio-well text-text-3"
          : "keycap-ink hover:opacity-95"
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
