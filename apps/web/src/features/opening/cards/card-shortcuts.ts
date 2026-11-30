import type { ReviewGrade } from "@aistudy/contracts";

export type CardShortcut =
  | { kind: "flip" }
  | { kind: "grade"; grade: ReviewGrade }
  | { kind: "hint" }
  | { kind: "navigate"; direction: "next" | "prev" };

export type CardShortcutEvent = {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  repeat?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
};

export type CardShortcutState = {
  flipped: boolean;
  disabled: boolean;
  blocked?: boolean;
  hasHint?: boolean;
  canNext?: boolean;
  canPrev?: boolean;
};

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]';
const OPEN_MODAL_SELECTOR = 'dialog[open], [role="dialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [aria-modal="true"]';
const INTERACTIVE_SELECTOR = 'a[href], button, summary, [role="button"], [role="link"]';

export function resolveCardShortcut(event: CardShortcutEvent, state: CardShortcutState): CardShortcut | null {
  if (state.disabled || state.blocked || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key === " " || event.key === "Enter") return { kind: "flip" };
  const lower = event.key.toLowerCase();
  if (lower === "h") return state.hasHint === false ? null : { kind: "hint" };
  if (lower === "j") return state.canNext === false ? null : { kind: "navigate", direction: "next" };
  if (lower === "k") return state.canPrev === false ? null : { kind: "navigate", direction: "prev" };
  if (!state.flipped) return null;
  const grades: Record<string, ReviewGrade> = { "1": "again", "2": "hard", "3": "good", "4": "easy" };
  const grade = grades[event.key];
  return grade ? { kind: "grade", grade } : null;
}

export function cardKeyboardBlocked(element: HTMLElement, target: EventTarget | null, options?: { key?: string }): boolean {
  const document = element.ownerDocument;
  if (!document.contains(element) || element.closest("[hidden], [inert]")) return true;
  const dialog = document.querySelector(OPEN_MODAL_SELECTOR);
  if (dialog && !dialog.contains(element)) return true;
  const targetElement = target instanceof HTMLElement ? target : target instanceof Node ? target.parentElement : null;
  if (targetElement?.closest(EDITABLE_SELECTOR)) return true;
  if (targetElement && (options?.key === " " || options?.key === "Enter")) {
    const interactive = targetElement.closest(INTERACTIVE_SELECTOR);
    if (interactive && interactive !== element && !element.contains(interactive)) return true;
  }
  return false;
}
