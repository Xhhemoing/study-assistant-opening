"use client";

import { NoteDestination } from "./note-destination";
import { TransitionLink as Link } from "../v3/motion/view-transition";
import { Check, LoaderCircle, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { snippetCreateInputSchema, type SnippetCreateInput } from "@aistudy/contracts";
import type { OpeningApi } from "../client/api";
import { buttonClass, inputClass, secondaryButtonClass, textareaClass, ui } from "../design/ui";
import { undoSavedSnippet, type SnippetDraft, type SnippetSaveResult } from "./save-snippet";
import { readSnippetSaveReceipt, saveSnippetWithReceipt, snippetSaveIdentity, startAnotherSnippetSave, subscribeSnippetSave, undoSnippetWithReceipt } from "./snippet-save-receipt";
import { libraryNotePath } from "../editor/library-paths";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { openingIntlLocale, useOpeningLocale } from "../opening-copy";

type Props = { conversationId?: string | null; draft: SnippetDraft; api: Pick<OpeningApi, "createSnippet">; onClose: () => void };
type UndoPrompt =
  | { kind: "available"; documentId: string; deadline: number }
  | { kind: "pending" }
  | { kind: "unknown" }
  | { kind: "failed"; message: string };

export function SaveSnippetDialog(props: Props) {
  const { copy } = useOpeningLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const descriptionId = useId();
  const identity = `note:${snippetSaveIdentity(props.draft.input)}`;
  return <dialog ref={dialog} aria-label={copy.saveSnippet.dialogTitle} aria-describedby={descriptionId}
    className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-xl overflow-visible bg-transparent p-0 text-text backdrop:bg-ink/30">
    <SaveSnippetDialogBody key={identity} {...props} dialog={dialog} identity={identity} descriptionId={descriptionId} />
  </dialog>;
}

function SaveSnippetDialogBody({ draft, conversationId, api, onClose, dialog, identity, descriptionId }: Props & {
  dialog: RefObject<HTMLDialogElement | null>; identity: string; descriptionId: string;
}) {
  const { locale, copy } = useOpeningLocale();
  const t = copy.saveSnippet;
  const copyRef = useRef(t);
  copyRef.current = t;
  const prompt = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const closePromptButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const titleId = useId(), textId = useId();
  const [recovery] = useState(() => {
    if (typeof window === "undefined") return { receipt: null, blocked: false };
    try { return { receipt: readSnippetSaveReceipt(identity), blocked: false }; }
    catch { return { receipt: null, blocked: true }; }
  });
  const [title, setTitle] = useState(recovery.receipt?.input.title ?? draft.input.title);
  const [text, setText] = useState(recovery.receipt?.input.text ?? draft.input.text);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SnippetSaveResult | { kind: "undo-unknown" } | null>(recovery.receipt?.status === "saved" ? { kind: "saved", documentId: recovery.receipt.documentId } : recovery.receipt?.status === "unknown" ? { kind: "unknown" } : null);
  const [undoPrompt, setUndoPrompt] = useState<UndoPrompt | null>(null);
  const [existing, setExisting] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [storageError, setStorageError] = useState("");
  useEffect(() => {
    const update = () => {
      try {
        const receipt = readSnippetSaveReceipt(identity);
        setBusy(receipt?.status === "pending" || receipt?.status === "undo-pending");
        if (receipt?.status === "saved") {
          setResult({ kind: "saved", documentId: receipt.documentId });
          const deadline = receipt.undoUntilMs;
          if (deadline !== undefined && deadline > Date.now()) {
            setSeconds(Math.ceil((deadline - Date.now()) / 1000));
            setUndoPrompt({ kind: "available", documentId: receipt.documentId, deadline });
          }
        }
        if (receipt?.status === "unknown") setResult({ kind: "unknown" });
        if (receipt?.status === "undo-unknown") setResult({ kind: "undo-unknown" });
        if (!receipt) setResult(null);
      } catch { setStorageError(copyRef.current.storageBlockedMessage); }
    };
    const unsubscribe = subscribeSnippetSave(identity, update); update(); return unsubscribe;
  }, [identity]);
  const locked = result?.kind === "saved" || result?.kind === "unknown" || result?.kind === "undo-unknown";
  const input: SnippetCreateInput = { ...draft.input, title, text };
  const valid = snippetCreateInputSchema.safeParse(input).success;

  const showPrompt = Boolean(undoPrompt);
  useEffect(() => {
    const current = dialog.current;
    if (!current || dismissed) return;
    if (!previousFocus.current && document.activeElement instanceof HTMLElement) previousFocus.current = document.activeElement;
    if (showPrompt) {
      current.show();
      undoButton.current?.focus();
    } else {
      current.showModal();
    }
    return () => { if (current.open) current.close(); };
  }, [dialog, dismissed, showPrompt]);

  const deadline = undoPrompt?.kind === "available" ? undoPrompt.deadline : null;
  const dismissPrompt = useCallback(() => {
    if (prompt.current?.contains(document.activeElement)) previousFocus.current?.focus();
    setDismissed(true);
    onClose();
  }, [onClose]);
  useEffect(() => {
    const current = dialog.current;
    if (!current || dismissed) return;
    const cancel = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      if (showPrompt) dismissPrompt();
      else onClose();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      // The source reader can dispatch cancel during capture for this keypress.
      if (!event.defaultPrevented) cancel(event);
    };
    current.addEventListener("cancel", cancel);
    current.addEventListener("keydown", keydown);
    return () => {
      current.removeEventListener("cancel", cancel);
      current.removeEventListener("keydown", keydown);
    };
  }, [busy, dialog, dismissed, dismissPrompt, onClose, showPrompt]);
  useEffect(() => {
    if (!showPrompt || dismissed || busy) return;
    const captureEscape = (event: KeyboardEvent) => {
      const current = dialog.current;
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat
        || !current?.open || current.closest("[hidden],[inert]")) return;
      const focusedDialog = event.target instanceof Element
        ? event.target.closest('dialog[open], [role="dialog"], [role="alertdialog"]')
        : null;
      if (focusedDialog && !focusedDialog.contains(current)) return;
      // Radix's document capture sees Escape before the nonmodal dialog's own handler.
      event.preventDefault();
      event.stopImmediatePropagation();
      dismissPrompt();
    };
    window.addEventListener("keydown", captureEscape, true);
    return () => window.removeEventListener("keydown", captureEscape, true);
  }, [busy, dialog, dismissed, dismissPrompt, showPrompt]);
  useEffect(() => {
    if (deadline === null) return;
    const tick = window.setInterval(() => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 1000);
    const expire = window.setTimeout(dismissPrompt, Math.max(0, deadline - Date.now()));
    return () => { window.clearInterval(tick); window.clearTimeout(expire); };
  }, [deadline, dismissPrompt]);

  useEffect(() => {
    if (undoPrompt?.kind && undoPrompt.kind !== "available" && document.activeElement === document.body) {
      closePromptButton.current?.focus();
    }
  }, [undoPrompt?.kind]);

  async function confirm() {
    if (busy || locked || recovery.blocked || storageError || !valid) return;
    setBusy(true);
    setResult(null);
    try {
      const saved = await saveSnippetWithReceipt(identity, input, value => api.createSnippet(value));
      if (saved.kind === "failed") setResult(saved);
    }
    catch (reason) { setStorageError(userFacingMessage(reason, copyRef.current.cannotPersistRequest)); }
    finally { setBusy(false); }
  }

  async function undo() {
    if (undoPrompt?.kind !== "available" || Date.now() >= undoPrompt.deadline) return;
    setUndoPrompt({ kind: "pending" });
    try {
      const outcome = await undoSnippetWithReceipt(identity, undoPrompt.documentId, undoSavedSnippet);
      if (outcome.kind === "undone") setUndoPrompt(null);
      else setUndoPrompt(outcome);
    } catch {
      setUndoPrompt({ kind: "failed", message: copyRef.current.cannotPersistUndo });
    }
  }

  if (dismissed) return null;

  return !undoPrompt ? <form className="max-h-[90dvh] overflow-y-auto rounded-xl border border-line bg-surface shadow-xl"
    onSubmit={(event) => { event.preventDefault(); if (!existing) void confirm(); }}>
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-sm font-semibold">{t.dialogTitle}</h2>
        <button type="button" className={ui.icon} aria-label={t.closeDialogAria} disabled={busy} onClick={onClose}><X size={16} aria-hidden /></button>
      </header>
      <div className="space-y-4 px-5 py-4">
        {recovery.blocked || storageError ? <p role="alert" className="text-xs text-warn">{storageError || t.storageBlockedMessage}</p> : null}
        {draft.notice ? <p role="status" className="rounded-md border border-warn/25 bg-warn-soft px-3 py-2 text-xs leading-6 text-warn">{draft.notice}</p> : null}
        <div id={descriptionId} className="space-y-1 text-xs leading-6 text-text-2">
          <p>{t.descriptionLine1}</p>
          <p>{t.descriptionLine2}</p>
        </div>
        {result?.kind === "saved" ? <div role="status" className="space-y-3 rounded-md border border-accent/25 bg-accent-soft p-3 text-sm text-accent">
          <p className="flex items-center gap-2"><Check size={16} aria-hidden />{t.savedReceipt}</p><button type="button" className={secondaryButtonClass} onClick={() => {
            try { startAnotherSnippetSave(identity); setResult(null); }
            catch { setStorageError(t.cannotStartAnother); }
          }}>{t.saveAsAnotherNote}</button>
          <div className="flex flex-wrap gap-2"><Link className={secondaryButtonClass} href={libraryNotePath("/opening/library", result.documentId)}>{t.openNote}</Link><Link className={secondaryButtonClass} href="/opening/library?tab=notes">{t.viewAllNotes}</Link></div>
        </div> : <>
          <div className="space-y-1.5"><label className={ui.label} htmlFor={titleId}>{t.noteTitleLabel}</label>
            <input id={titleId} className={inputClass} value={title} maxLength={200} disabled={busy || locked} onChange={(event) => setTitle(event.target.value)} required />
          </div>
          <div className="space-y-1.5"><label className={ui.label} htmlFor={textId}>{t.snippetBodyLabel}</label>
            <textarea id={textId} className={`${textareaClass} min-h-48`} value={text} maxLength={20_000} disabled={busy || locked} onChange={(event) => setText(event.target.value)} required />
            <p className="text-xs text-text-3">{t.charCountHint(text.length.toLocaleString(openingIntlLocale(locale)))}</p>
          </div>
          {!locked && !busy && <div><button type="button" aria-expanded={existing} className={secondaryButtonClass} onClick={() => setExisting(!existing)}>
            {existing ? (locale === "en" ? "Back to new note" : "返回新建笔记") : (locale === "en" ? "Insert into existing note" : "插入已有笔记")}</button>
            {existing && text.trim() && <NoteDestination conversationId={draft.input.savedTurnId ? conversationId : null} text={text} en={locale === "en"} />}</div>}
          {!valid ? <p className="text-xs leading-5 text-warn">{t.validationHint}</p> : null}
        </>}
        {result?.kind === "failed" ? <p role="alert" className="text-xs leading-6 text-danger">{t.saveFailedPrefix}{result.message}</p> : null}
        {result?.kind === "unknown" ? <div role="alert" className="space-y-2 rounded-md border border-warn/25 bg-warn-soft p-3 text-xs leading-6 text-warn">
          <p>{t.saveUnknownMessage}</p>
          <Link className={secondaryButtonClass} href="/opening/library?tab=notes">{t.checkNotesList}</Link>
        </div> : null}
        {result?.kind === "undo-unknown" ? <div role="alert" className="space-y-2 rounded-md border border-warn/25 bg-warn-soft p-3 text-xs leading-6 text-warn">
          <p>{t.undoUnknownMessage}</p>
          <Link className={secondaryButtonClass} href="/opening/library?tab=notes">{t.checkNotesList}</Link>
        </div> : null}
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">
        <button type="button" className={secondaryButtonClass} disabled={busy} onClick={onClose}>{locked ? t.close : t.cancel}</button>
        {!locked && !existing ? <button type="submit" className={buttonClass} disabled={busy || recovery.blocked || Boolean(storageError) || !valid}>{busy ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}{busy ? t.saving : t.confirmSaveNote}</button> : null}
      </footer>
  </form> : <div ref={prompt}
    className="fixed inset-x-4 bottom-4 z-50 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-surface p-3 text-sm text-text shadow-card sm:left-auto sm:right-6 sm:max-w-sm">
    {undoPrompt.kind === "available" ? <>
      <p id={descriptionId} role="status" className="flex items-center gap-2"><Check size={16} aria-hidden />{t.savedReceipt}</p>
      <button ref={undoButton} type="button" className={secondaryButtonClass} onClick={() => void undo()}><Undo2 size={14} aria-hidden />{t.undoSave}</button>
      <span aria-hidden="true" data-undo-countdown className="min-w-8 text-xs tabular-nums text-text-3">{t.undoCountdown(seconds)}</span>
    </> : undoPrompt.kind === "pending" ? <p id={descriptionId} role="status">{t.undoing}</p>
      : <p id={descriptionId} role="alert" className="text-warn">{undoPrompt.kind === "unknown" ? t.undoUnknownMessage : undoPrompt.message}</p>}
    <button ref={closePromptButton} type="button" className={ui.icon} aria-label={t.closeNoticeAria} disabled={busy} onClick={dismissPrompt}><X size={16} aria-hidden /></button>
  </div>;
}
