"use client";
import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ui } from "./ui";

const WIDE_INSPECTOR_QUERY = "(min-width: 1100px)";

export function Inspector({ open, onClose, children, title = "学习上下文", id = "exploration-context" }: {
  open: boolean; onClose(): void; children: ReactNode; title?: string; id?: string;
}) {
  const [wide, setWide] = useState(false);
  const [contentHost, setContentHost] = useState<HTMLDivElement | null>(null);
  const contentHostRef = useRef<HTMLDivElement | null>(null);
  const aside = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const preservedFocus = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const focusedOnOpen = useRef(false);
  const titleId = useId();

  useLayoutEffect(() => {
    const host = document.createElement("div");
    host.className = "flex h-full min-h-0 flex-1 flex-col";
    contentHostRef.current = host;
    setContentHost(host);
    return () => {
      if (contentHostRef.current === host) contentHostRef.current = null;
      host.remove();
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia(WIDE_INSPECTOR_QUERY);
    const update = () => {
      // Capture focused descendant BEFORE setWide triggers React to unmount the old shell.
      const host = contentHostRef.current;
      if (host && document.activeElement instanceof HTMLElement && host.contains(document.activeElement)) {
        preservedFocus.current = document.activeElement;
      }
      setWide(media.matches);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Keep a single fixed portal host and move it between <aside> and <dialog>
  // so crossing the 1100px breakpoint preserves mounted children (e.g. active recordings).
  useLayoutEffect(() => {
    if (!open || !contentHost) return;
    const shell = wide ? aside.current : dialog.current;
    if (!shell) return;
    // Capture the launcher BEFORE modal.showModal() moves focus inside <dialog>.
    if (!wasOpen.current) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      wasOpen.current = true;
      focusedOnOpen.current = false;
    }
    const focused =
      (document.activeElement instanceof HTMLElement && contentHost.contains(document.activeElement)
        ? document.activeElement
        : null) ?? preservedFocus.current;
    preservedFocus.current = null;
    if (contentHost.parentNode !== shell) {
      shell.appendChild(contentHost);
    }
    const modal = !wide ? dialog.current : null;
    if (modal && !modal.open) modal.showModal?.();
    if (focused?.isConnected && contentHost.contains(focused) && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
    return () => {
      if (document.activeElement instanceof HTMLElement && contentHost.contains(document.activeElement)) {
        preservedFocus.current = document.activeElement;
      }
      // Capture and close the modal node before React can unmount it (open→false or wide→true)
      // so top-layer inert is cleared even when no dialog[open] remains in the DOM.
      modal?.close?.();
    };
  }, [open, wide, contentHost]);

  useEffect(() => {
    if (open) {
      if (contentHost && !focusedOnOpen.current) {
        focusedOnOpen.current = true;
        heading.current?.focus();
      }
      return;
    }
    preservedFocus.current = null;
    focusedOnOpen.current = false;
    if (wasOpen.current) {
      wasOpen.current = false;
      const previous = opener.current;
      opener.current = null;
      if (previous?.isConnected) previous.focus();
    }
  }, [open, contentHost]);

  useEffect(() => () => {
    preservedFocus.current = null;
    focusedOnOpen.current = false;
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const previous = opener.current;
    opener.current = null;
    if (previous?.isConnected) previous.focus();
  }, []);

  if (!open) return null;

  const body = (
    <div
      className="flex h-full min-h-0 flex-1 flex-col"
      onKeyDown={event => {
        if (wide && event.key === "Escape") onClose();
      }}
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
        <h2 ref={heading} tabIndex={-1} id={titleId} className="text-xs font-semibold text-text outline-none">{title}</h2>
        <button type="button" className={ui.icon} aria-label="关闭上下文" onClick={onClose}><X size={15} aria-hidden="true" /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </div>
  );

  return (
    <>
      {wide ? (
        <aside
          ref={aside}
          id={id}
          aria-label={title}
          onKeyDown={event => { if (event.key === "Escape") onClose(); }}
          className="flex w-80 shrink-0 flex-col border-l border-line/80 bg-surface/95 shadow-card transition-[opacity,transform,width] duration-200 ease-out-strong motion-reduce:transition-none xl:w-96"
        />
      ) : (
        <dialog
          ref={dialog}
          id={id}
          aria-labelledby={titleId}
          onCancel={event => { event.preventDefault(); onClose(); }}
          onClick={event => { if (event.target === event.currentTarget) onClose(); }}
          className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[min(380px,100%)] max-w-none border-0 bg-surface p-0 text-text shadow-float backdrop:bg-ink/25 motion-reduce:transition-none"
        />
      )}
      {contentHost ? createPortal(body, contentHost) : null}
    </>
  );
}
export const ResponsiveInspector = Inspector;
