"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Layers2, Sparkles, X } from "lucide-react";
import { createOpeningCardsClient } from "../cards/cards-client";
import type { CurrentStudyContext } from "../assistant/current-study-context";
import { studyConversationHref, studyConversationIdentity } from "../assistant/study-conversation-context";
import { userFacingMessage } from "../../../lib/user-facing-error";
import { ExplanationActions, type ExplanationAction } from "./explanation-actions";
import {
  LessonSelectionAskPayloadContext,
  SELECTION_ASK_MAX_EXCERPT_LENGTH,
  SPOILER_DOM_EXCLUDE_SELECTOR,
  buildSelectionAskPayload,
  extractSelectionBlockAnchor,
  sanitizeSelectionAskContext,
  type SelectionAskBlockAnchor,
  type SelectionAskPayload,
} from "./selection-ask-payload";
import { SelectionNoteSave } from "./selection-note-save";

export type { SelectionAskPayload } from "./selection-ask-payload";

export const LessonSelectionAskContext = createContext<((text: string) => void) | null>(null);

export type SelectionAskProps = {
  binding: CurrentStudyContext | null;
  children: ReactNode;
  onAsk?: (text: string) => void;
  /** Wave F-3a hook: optional structured selection ask callback preserving onAsk compatibility. */
  onAskSelection?: (payload: SelectionAskPayload) => void;
};

const ANCHOR_CLASS = "[anchor-name:--lesson-selection]";
const BUBBLE_POSITION_CLASS = [
  "sticky bottom-0 z-30 space-y-2 rounded-card border border-line bg-popover p-1.5 text-text shadow-float motion-safe:animate-pop",
  "[@media(pointer:fine)]:fixed [@media(pointer:fine)]:bottom-20 [@media(pointer:fine)]:right-5 [@media(pointer:fine)]:max-w-xs",
  "[@media(pointer:fine)]:supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:inset-auto",
  "[@media(pointer:fine)]:supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:my-2",
  "[@media(pointer:fine)]:supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:[position-anchor:--lesson-selection]",
  "[@media(pointer:fine)]:supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:[position-area:block-end]",
  "[@media(pointer:fine)]:supports-[anchor-name:--lesson-selection]:supports-[position-area:block-end]:[position-try-fallbacks:flip-block,flip-inline]",
].join(" ");

const prose = '[data-catalog="text"],[data-catalog="math"],[data-catalog="step"],[data-catalog="example"],[data-bilingual-problem="true"]';
const excluded = `input,textarea,select,button,a,[contenteditable="true"],[data-inline-attempt],[hidden],[inert],${SPOILER_DOM_EXCLUDE_SELECTOR}`;

/** Only a selection wholly inside one visible instructional region may become background text. */
export function selectedLessonExcerpt(root: HTMLElement, selection: Pick<Selection, "anchorNode" | "focusNode" | "isCollapsed" | "toString"> | null): string {
  if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode) return "";
  const element = (node: Node) => node.nodeType === 1 ? node as Element : node.parentElement;
  const start = element(selection.anchorNode), end = element(selection.focusNode);
  if (!start || !end || !root.contains(start) || !root.contains(end) || start.closest(excluded) || end.closest(excluded)) return "";
  const region = start.closest(prose);
  if (!region || !root.contains(region) || end.closest(prose) !== region) return "";
  return selection.toString().trim();
}

let cachedCards: ReturnType<typeof createOpeningCardsClient> | null = null;
const cardsClient = () => (cachedCards ??= createOpeningCardsClient());

export function SelectionAsk({ binding, children, onAsk, onAskSelection }: SelectionAskProps) {
  const inheritedAsk = useContext(LessonSelectionAskContext);
  const inheritedAskSelection = useContext(LessonSelectionAskPayloadContext);
  const ask = onAsk ?? inheritedAsk;
  const askSelection = onAskSelection ?? inheritedAskSelection;
  const canAsk = Boolean(ask || askSelection);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef<Element | null>(null);
  const identity = binding ? `${studyConversationIdentity(binding.context)}:${binding.context.purpose ?? "learning_help"}` : "";
  const [selection, setSelection] = useState<{ identity: string; text: string; blockAnchor?: SelectionAskBlockAnchor } | null>(null);
  const clearAnchor = () => {
    anchor.current?.classList?.remove(ANCHOR_CLASS);
    anchor.current = null;
  };
  const dismissSelection = () => {
    clearAnchor();
    if (typeof window !== "undefined") {
      const native = window.getSelection?.();
      if (native && root.current && selectedLessonExcerpt(root.current, native)) {
        native.removeAllRanges?.();
      }
    }
    setSelection(null);
  };
  useEffect(() => {
    if (!identity) return;
    const update = () => {
      if (!root.current) return;
      const native = window.getSelection();
      const text = selectedLessonExcerpt(root.current, native);
      anchor.current?.classList?.remove(ANCHOR_CLASS);
      const node = native?.anchorNode;
      const anchorElement = text ? (node?.nodeType === 1 ? node as Element : node?.parentElement ?? null) : null;
      anchor.current = anchorElement;
      anchor.current?.classList?.add(ANCHOR_CLASS);
      const blockAnchor = text ? extractSelectionBlockAnchor(anchorElement, root.current) : undefined;
      setSelection({ identity, text, ...(blockAnchor ? { blockAnchor } : {}) });
    };
    document.addEventListener("selectionchange", update);
    return () => { document.removeEventListener("selectionchange", update); clearAnchor(); };
  }, [identity]);
  const excerpt = selection?.identity === identity ? selection.text : "";
  const blocked = binding?.blockedReason || (binding?.isQuestion && !binding.learningAttempt ? "先保存自己的原答案，再围绕本题提问。" : undefined);
  const tooLong = excerpt.length > SELECTION_ASK_MAX_EXCERPT_LENGTH;
  // 选中即学：问 AI / 做卡片。做卡片时冻结选中文本（聚焦输入框会清掉页面选区）。
  const [card, setCard] = useState<{ back: string; front: string; state: "edit" | "saving" | "saved" | "error"; message?: string } | null>(null);
  const cardSession = useRef(0);
  const cardCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearCardCloseTimer = () => {
    if (cardCloseTimer.current !== null) {
      clearTimeout(cardCloseTimer.current);
      cardCloseTimer.current = null;
    }
  };
  const openCard = (back: string) => {
    clearCardCloseTimer();
    cardSession.current += 1;
    setCard({ back, front: "", state: "edit" });
  };
  const closeCard = () => {
    clearCardCloseTimer();
    cardSession.current += 1;
    setCard(null);
  };
  useEffect(() => () => {
    cardSession.current += 1;
    clearCardCloseTimer();
  }, []);
  const open = Boolean(binding && (card || excerpt));
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (root.current?.closest?.("[hidden],[inert]")) return;
      if (
        typeof document.querySelectorAll === "function" &&
        [...document.querySelectorAll('dialog[open]:not([data-study-companion]),[role="dialog"][data-state="open"]')].some(
          el => !el.closest?.("[hidden],[inert]")
        )
      ) return;
      event.preventDefault();
      event.stopPropagation?.();
      if (card) {
        if (card.state !== "saving") closeCard();
        return;
      }
      dismissSelection();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, card]);
  function handleAsk(action: ExplanationAction) {
    if (!binding) return;
    const payload = buildSelectionAskPayload({
      action,
      excerpt,
      binding,
      blockAnchor: selection?.identity === identity ? selection.blockAnchor : undefined,
    });
    askSelection?.(payload);
    if (onAsk || !askSelection) {
      ask?.(payload.prompt);
    }
  }
  async function saveCard() {
    if (!card || !card.front.trim() || card.state === "saving" || card.state === "saved") return;
    const sessionId = ++cardSession.current;
    const draft = { ...card, state: "saving" as const };
    clearCardCloseTimer();
    setCard(draft);
    try {
      await cardsClient().createCard({ front: draft.front.trim(), back: draft.back, courseId: binding?.context.courseId ?? null });
      if (cardSession.current !== sessionId) return;
      setCard({ ...draft, state: "saved" });
      clearCardCloseTimer();
      cardCloseTimer.current = setTimeout(() => {
        cardCloseTimer.current = null;
        if (cardSession.current !== sessionId) return;
        setCard(null);
      }, 1400);
    } catch (reason) {
      if (cardSession.current !== sessionId) return;
      setCard({ ...draft, state: "error", message: userFacingMessage(reason, "卡片保存失败") });
    }
  }
  return <div ref={root} className="min-w-0 space-y-5">
    {children}
    {binding && card ? <form className="fixed bottom-20 right-5 z-30 w-80 max-w-[calc(100vw-2.5rem)] space-y-2 rounded-card border border-line bg-surface p-3 text-text shadow-lg motion-safe:animate-pop" data-selection-card-form="true" onSubmit={event => { event.preventDefault(); void saveCard(); }}>
      <label className="block text-meta text-text-2">卡片正面（问自己什么）<input autoFocus className="mt-1 min-h-10 w-full rounded-ctl border border-line bg-surface px-3 text-ui text-text" value={card.front} maxLength={500} onChange={event => setCard({ ...card, front: event.target.value, state: card.state === "error" ? "edit" : card.state })} /></label>
      <p className="line-clamp-3 rounded-ctl bg-surface-2 px-3 py-2 text-meta text-text-2">背面：{card.back}</p>
      {card.state === "error" ? <p role="alert" className="text-meta text-danger">{card.message}</p> : null}
      <div className="flex justify-end gap-1">
        <button type="button" disabled={card.state === "saving"} className="min-h-9 rounded-pill px-3 text-ui text-text-2 hover:bg-surface-2 disabled:opacity-50" onClick={closeCard}>取消</button>
        <button type="submit" disabled={!card.front.trim() || card.state === "saving" || card.state === "saved"} className="min-h-9 rounded-pill bg-ink px-3 text-ui font-medium text-on-ink disabled:opacity-50">{card.state === "saving" ? "保存中…" : card.state === "saved" ? "已加入卡片" : "加入卡片"}</button>
      </div>
    </form> : binding && excerpt ? <div className={BUBBLE_POSITION_CLASS} data-selection-ask-controls="true">
      {blocked || tooLong ? <><div className="flex items-center justify-between gap-1"><button type="button" disabled className="flex min-h-10 items-center gap-2 rounded-pill px-3 text-sm text-text-3"><Sparkles size={16} aria-hidden="true" />问 AI</button><button type="button" aria-label="关闭选中操作" className="flex min-h-9 min-w-9 items-center justify-center rounded-pill text-text-3 hover:bg-surface-2 hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring" onPointerDown={event => event.preventDefault()} onClick={dismissSelection}><X size={14} aria-hidden="true" /></button></div><p role="status" className="px-2 pb-1 text-xs leading-5 text-text-2">{blocked || "选中的内容较长，请缩小到 4000 字以内再提问。"}</p></>
        : <div className="flex flex-wrap items-center gap-0.5">{canAsk ? <ExplanationActions onAction={handleAsk} /> : <a className="flex min-h-10 items-center gap-2 rounded-pill px-3 text-sm font-medium text-ai-1 hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring" href={studyConversationHref(sanitizeSelectionAskContext({ ...binding.context, fragment: excerpt }))} onPointerDown={event => event.preventDefault()}><Sparkles size={16} aria-hidden="true" />我没懂</a>}
          <SelectionNoteSave key={JSON.stringify([identity, excerpt])} context={sanitizeSelectionAskContext({ ...binding.context, fragment: excerpt })} />
          <button type="button" className="flex min-h-10 items-center gap-2 rounded-pill px-3 text-sm text-text-2 hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" onPointerDown={event => event.preventDefault()} onClick={() => openCard(excerpt.slice(0, 4000))}><Layers2 size={16} aria-hidden="true" />制成卡片</button>
          <button type="button" aria-label="关闭选中操作" className="ml-auto flex min-h-9 min-w-9 items-center justify-center rounded-pill text-text-3 hover:bg-surface-2 hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring" onPointerDown={event => event.preventDefault()} onClick={dismissSelection}><X size={14} aria-hidden="true" /></button></div>}
    </div> : null}
  </div>;
}
